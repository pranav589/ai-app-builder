// The render gate: mounts the screens a change touched in a headless jsdom window and reports what broke.
//
// The screens are AI-written code, and a jsdom window is not a security boundary: anything it hands the page leads
// back to the host's Function constructor, and from there to process.env and the disk. So the window lives in a child
// process (render-worker.ts + render-core.ts), never in the API process. The child gets none of the API's environment
// and, where Node has a permission model, may read only its own code, node_modules and the preview bundle, and may not
// start processes. Node's permission model has no switch for the network, so the worker can still make outbound
// requests: deploy it somewhere that restricts egress if that matters.
//
// Each child has one window and runs one check at a time (a check mounts it screen by screen). Up to
// gateConcurrency() children run side by side, a check going to the one with the shortest line; each is started on
// first use and reused until it sits idle for 5 minutes, and a check that hangs or kills one fails and gets a fresh
// child next time.

import { fork, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import type { GateResult, Workspace } from "@app/shared/verify/types"
import { withPackageModules } from "../../packages/packages.service"
import { BACKEND_ROOT } from "./backend-root"
import { gateConcurrency } from "./concurrency"
import { idleRelease } from "../../idle-release"
import type { OutlineReply, RenderJob, RenderReply } from "./render-worker"
import { noteSpan, traceSpan } from "../../tracing/context"

// A check mounts every screen several times; this only has to catch a screen stuck in a loop.
const CHECK_TIMEOUT_MS = 90_000

// scripts/build.mjs puts render-worker.js beside the server bundle; from source (dev, tests) the TypeScript file runs through tsx.
const WORKER_FILE = fileURLToPath(new URL(import.meta.url.endsWith(".js") ? "./render-worker.js" : "./render-worker.ts", import.meta.url))
export const RUNTIME_JS_PATH = process.env.PREVIEW_RUNTIME_JS_PATH || path.join(BACKEND_ROOT, "../frontend/public/preview/runtime.js")

/** Only what the worker needs: none of the API's keys, database URLs or tokens. */
const workerEnv = (): NodeJS.ProcessEnv => ({ PREVIEW_RUNTIME_JS_PATH: RUNTIME_JS_PATH })

/** Node's permission-model flags: read access to the worker's own files and nothing else, no child processes. Null where this Node has none. */
function isolationArgs(workerFile: string): string[] | null {
  const flag = ["--permission", "--experimental-permission"].find((f) => process.allowedNodeEnvironmentFlags.has(f))
  if (!flag) return null
  const reads = [workerFile, path.join(BACKEND_ROOT, "package.json"), RUNTIME_JS_PATH]
  // Workspaces hoist dependencies, so jsdom can be in any ancestor's node_modules.
  for (let dir = BACKEND_ROOT; ; dir = path.dirname(dir)) {
    const modules = path.join(dir, "node_modules")
    if (existsSync(modules)) reads.push(path.join(modules, "*"))
    if (path.dirname(dir) === dir) break
  }
  return [flag, ...reads.map((p) => `--allow-fs-read=${p}`)]
}

let warned = false

export function spawnRenderWorker(file: string): ChildProcess {
  const fromSource = file.endsWith(".ts")
  const isolation = fromSource ? null : isolationArgs(file)
  if (!fromSource && !isolation && !warned) {
    warned = true
    console.warn("[render-gate] This Node has no permission model: the render worker has no secrets in its environment but can read any file the API can.")
  }
  const child = fork(file, [], {
    cwd: BACKEND_ROOT,
    env: workerEnv(),
    // tsx loads the TypeScript source (dev, tests); that needs to start its own helper process, so it can't run isolated.
    execArgv: fromSource ? ["--import", "tsx"] : (isolation ?? []),
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  })
  // The worker alone must not keep the API (or a test run) alive.
  child.unref()
  child.channel?.unref()
  return child
}

type Worker = { child: ChildProcess; settle: ((reply: RenderReply | OutlineReply | null) => void) | null }

/** One per slot: its child (started on first use, replaced after a crash) and its own line of checks. */
type Slot = { worker: Worker | null; lock: Promise<unknown>; queued: number; idle: { touch: () => void } }

// A child holds its jsdom window with the preview bundle loaded, about 0.2-0.3 GB; one with no checks this long is stopped.
const IDLE_MS = 5 * 60 * 1000

function newSlot(): Slot {
  const slot: Slot = {
    worker: null,
    lock: Promise.resolve(),
    queued: 0,
    idle: idleRelease(IDLE_MS, () => {
      if (slot.queued || !slot.worker) return
      slot.worker.child.kill()
      slot.worker = null
    }),
  }
  return slot
}

const slots: Slot[] = []
let nextId = 0

function startWorker(slot: Slot): Worker {
  const w: Worker = { child: spawnRenderWorker(WORKER_FILE), settle: null }
  w.child.on("message", (reply: RenderReply | OutlineReply) => w.settle?.(reply))
  const gone = () => {
    if (slot.worker === w) slot.worker = null
    w.settle?.(null)
  }
  w.child.on("exit", gone)
  w.child.on("error", gone)
  return w
}

type Job = { ws: Workspace; changed?: string[] } | { warm: true } | { outline: { ws: Workspace; screenPath: string } }

/** The worker's reply, or why there is none (a timeout or a crash, after which the worker is replaced). */
async function run(slot: Slot, job: Job): Promise<RenderReply | OutlineReply | string> {
  const w = (slot.worker ??= startWorker(slot))
  const id = ++nextId

  const outcome = await new Promise<RenderReply | OutlineReply | "gone" | "timeout">((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), CHECK_TIMEOUT_MS)
    w.settle = (reply) => {
      clearTimeout(timer)
      resolve(reply ?? "gone")
    }
    try {
      w.child.send({ id, ...job, crashFirstScreen: process.env.NODE_ENV !== "production" && process.env.VERIFY_DEBUG_INJECT === "crash" } as RenderJob, (err) => err && w.settle?.(null))
    } catch {
      w.settle(null)
    }
  })
  w.settle = null

  if (typeof outcome === "object" && outcome.id === id) return outcome

  // Stuck mid-mount, or gone: its state is unknown, so the next check gets a fresh one.
  w.child.kill("SIGKILL")
  if (slot.worker === w) slot.worker = null
  return outcome === "timeout"
    ? `The render check didn't finish within ${CHECK_TIMEOUT_MS / 1000} seconds. A screen is probably stuck in a loop or rendering forever.`
    : "The render check stopped unexpectedly while mounting the screens. A screen may be exhausting memory or crashing the renderer."
}

/** Runs `job` on the slot with the shortest line, opening a new slot while there are fewer than gateConcurrency(). */
const queued = (job: Job) => {
  const idle = slots.find((s) => s.queued === 0)
  const slot = idle ?? (slots.length < gateConcurrency() ? slots[slots.push(newSlot()) - 1] : slots.reduce((a, b) => (b.queued < a.queued ? b : a)))
  slot.queued++
  const asked = Date.now()
  const next = slot.lock
    .then(() => {
      noteSpan({ queueMs: Date.now() - asked })
      return run(slot, job)
    })
    .finally(() => {
      if (--slot.queued === 0) slot.idle.touch()
    })
  slot.lock = next.catch(() => {})
  return next
}

export async function renderGate(ws: Workspace, changed?: string[]): Promise<GateResult> {
  const t0 = performance.now()
  const reply = await queued({ ws: await withPackageModules(ws), changed })
  if (typeof reply === "object" && "result" in reply) return reply.result
  return {
    gate: "render",
    ok: false,
    ms: performance.now() - t0,
    diagnostics: [{ gate: "render", code: "render_error", severity: "error", message: typeof reply === "string" ? reply : "The render check gave no result." }],
  }
}

/** The text, spacing and source line of what a screen shows (see outlineInWindow). Empty when it can't be read: the editor works without it. */
export async function describeScreenLayout(ws: Workspace, screenPath: string): Promise<string> {
  return traceSpan("step", "read layout", async (span) => {
    const reply = await queued({ outline: { ws: await withPackageModules(ws), screenPath } })
    const outline = typeof reply === "object" && "outline" in reply ? reply.outline : ""
    span.set({ input: screenPath, output: outline })
    return outline
  })
}

/** Starts the worker and loads its window ahead of the first build. Never throws: a failure just means the first check is slow. */
export const warmRenderGate = (): Promise<void> => queued({ warm: true }).then(() => {}, () => {})
