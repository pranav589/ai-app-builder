import { and, eq } from "drizzle-orm"
import { db, projects } from "@/db"
import { getLastMessageSender, getProjectForUser, getProjectStatusForUser, updateProjectTheme as dbUpdateTheme } from "../projects/projects.service"
import { wakeRunDispatcher } from "./dispatcher"
import { parseElementRef } from "@app/shared/agent/element-context"
import { saveMessage } from "./history"
import { latestPlan, saveUserMessage, applyCanvasEdits as orchestratorCanvasEdits, repairFile } from "./orchestrator"
import {
  activeRun,
  DEAD_MESSAGE,
  eventStreamResponse,
  failQueuedRun,
  finishRun,
  holdRun,
  openRun,
  runningTasksOf,
  silentRun,
  streamRun,
  type RunInput,
} from "./run-store"
import type { AgentEvent, AgentPhase } from "@app/shared/agent/types"
import { MAX_PROMPT_LENGTH } from "@app/shared/project-rules"
import { DEFAULT_BACKEND_PROVIDER, parseServices, providerInfo } from "@app/shared/app-backend/providers"
import { getProvider } from "../app-backend/registry"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { claimRepairAttempt } from "./repair-cap"
import { AgentConfigError } from "./config"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { logTiming } from "../timing"
import { traceTurn } from "../tracing/context"
import { withUsageContext } from "../usage/context"
import { updatePhones } from "../device/device.service"
import { syncBackendSchema } from "@/lib/app-backend/backend.service"
import { creditShortfall } from "../credits/credits.service"
import { withUserLock } from "./user-lock"
import { ianaTimeZone } from "./time-zone"
import { countFixAttempt, getDeviceErrorFix, markFixed, MAX_FIX_ATTEMPTS, noteFix, uncountFixAttempt } from "../device/errors"

/** `rejoin` is what a page that just opened sends: it joins a run that is going, or reports one that was cut off, but never starts work. */
export type AgentActionInput = {
  action: RunInput["action"] | "rejoin"
  text?: string
  screenId?: string
  element?: unknown
  services?: unknown
  provider?: unknown
  /** The creator's IANA timezone, from their browser. */
  timeZone?: unknown
}

export type AgentActionResult =
  | { type: "stream"; response: Response }
  | { type: "json"; status: number; body: unknown }

export async function handleAgentAction(
  userId: string,
  projectId: string,
  body: AgentActionInput,
  signal?: AbortSignal
): Promise<AgentActionResult> {
  const t0 = Date.now()
  const action = body.action
  const ACTIONS = ["start", "resume", "rejoin", "message", "approve", "backend"]
  if (!ACTIONS.includes(action)) {
    return { type: "json", status: 400, body: { error: "Bad request" } }
  }

  const text = String(body.text || "").trim()
  const screenId = String(body.screenId || "") || undefined
  const element = parseElementRef(body.element)
  if (action === "message" && !text) {
    return { type: "json", status: 400, body: { error: "Write a message first." } }
  }
  if (text.length > MAX_PROMPT_LENGTH) {
    return { type: "json", status: 400, body: { error: `Keep messages under ${MAX_PROMPT_LENGTH} characters.` } }
  }

  // Independent lookups against a remote DB: run them side by side.
  const [project, live] = await Promise.all([getProjectStatusForUser(projectId, userId), waitOutShortRun(projectId, signal)])
  if (!project) {
    return { type: "json", status: 404, body: { error: "Project not found." } }
  }

  if (live) {
    if (live.kind === "agent" && (action === "start" || action === "resume" || action === "rejoin")) {
      const resp = await streamRun(live.id, { join: true, signal })
      return { type: "stream", response: resp }
    }
    return { type: "json", status: 409, body: { error: "The agent is still working. Wait for it to finish, then send your message." } }
  }

  const status = (project.status ?? "draft") as AgentPhase

  // A project still marked as planning or building with no run going was cut off (the server restarted or died), and so
  // was an edit whose message never got an answer. Say so and offer Retry rather than starting work nobody asked for,
  // and spending credits on it; Retry sends `resume`, which does start the work, for this project only.
  if (action === "rejoin") {
    const cutOff = status === "planning" || status === "generating" || (status !== "draft" && (await getLastMessageSender(projectId)) === "user")
    const events: AgentEvent[] = cutOff ? [{ type: "error", message: DEAD_MESSAGE, retryable: true, free: true }, { type: "done" }] : [{ type: "phase", phase: status }, { type: "done" }]
    return { type: "stream", response: eventStreamResponse(events) }
  }

  let task: RunInput["task"] | null = null
  let extra: Partial<RunInput> = {}
  if (action === "backend") {
    const provider = getProvider(body.provider ?? DEFAULT_BACKEND_PROVIDER)
    if (!(await provider.connect.hasConnection(userId))) {
      return { type: "json", status: 409, body: { error: `Connect your ${providerInfo(provider.id).label} account first.`, reconnect: true } }
    }
    task = "backend"
    extra = { provider: provider.id, services: parseServices(provider.id, body.services), userId }
  } else if (action === "start" || action === "resume") {
    // The workspace sends "start" each time a draft is opened. One whose last message is ours (a question, "connect the
    // backend first") waits for the person: planning again would answer for them and be charged.
    if (status === "draft") task = (await getLastMessageSender(projectId)) === "assistant" ? null : "plan"
    else if (status === "planning") task = "plan"
    else if (status === "generating") task = "generate"
    else {
      const lastSender = await getLastMessageSender(projectId)
      if (lastSender === "user") task = "plan"
    }
  } else if (action === "message") {
    task = "plan"
  } else if (action === "approve") {
    if (!(await latestPlan(projectId))) {
      return { type: "json", status: 409, body: { error: "There's no plan to approve yet." } }
    }
    task = "generate"
  }

  if (!task) {
    const resp = eventStreamResponse([{ type: "phase", phase: status }, { type: "done" }])
    return { type: "stream", response: resp }
  }

  // The check and taking the run slot are one step per user: otherwise starts in several projects at once all see the
  // same balance and no run in flight, and each passes.
  const gate = await withUserLock(userId, async () => {
    const running = await runningTasksOf(userId)
    const short = await creditShortfall(userId, task, running)
    if (short) return { ok: false as const, short, running }
    const timeZone = ianaTimeZone(body.timeZone)
    return { ok: true as const, run: await openRun(projectId, "agent", { task, action, ...extra, ...(timeZone ? { timeZone } : {}) }) }
  })
  if (!gate.ok) {
    const { short, running } = gate
    const what = task === "generate" ? "building this app" : "this"
    const others = running.length ? ", counting your other project that is still working" : ""
    return { type: "json", status: 402, body: { error: `Not enough credits: ${what} needs at least ${short.needed}${others}, and you have ${Math.max(short.balance, 0)}.`, outOfCredits: true, needed: short.needed, balance: short.balance } }
  }

  const { run } = gate
  if (!run) {
    return { type: "json", status: 409, body: { error: "The agent is still working." } }
  }

  try {
    if (action === "message") await saveUserMessage(projectId, text, screenId, element)
    if (action === "approve") await saveUserMessage(projectId, text || "Looks good, start building.")
  } catch (e) {
    await failQueuedRun(run.id, "saving the user message failed", "Could not save your message.")
    throw e
  }

  wakeRunDispatcher()
  logTiming(projectId, `agent request pre-run (action=${action})`, Date.now() - t0)

  const resp = await streamRun(run.id, { join: false, signal })
  return { type: "stream", response: resp }
}

/** How long a message waits for a repair or canvas edit (seconds of work) to free the project. */
const SHORT_RUN_WAIT_MS = 60_000

/**
 * A runtime-crash repair or canvas edit holds the project for a few seconds,
 * often right after an edit lands, exactly when the user sends the next
 * message. Waiting it out beats rejecting the message. Returns the run still
 * active afterwards (an agent run, or a short one that overran), if any.
 */
async function waitOutShortRun(projectId: string, signal?: AbortSignal) {
  const until = Date.now() + SHORT_RUN_WAIT_MS
  let live = await activeRun(projectId)
  while (live && live.kind !== "agent" && Date.now() < until && !signal?.aborted) {
    await new Promise((r) => setTimeout(r, 500))
    live = await activeRun(projectId)
  }
  return live
}

export async function handleCanvasEdits(
  userId: string,
  projectId: string,
  edits: ElementEdit[],
  signal?: AbortSignal
) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return { status: 404, body: { error: "Project not found." } }

  let lock = await openRun(projectId, "canvas-edit")
  for (let i = 0; !lock && i < 40 && !signal?.aborted; i++) {
    if ((await activeRun(projectId))?.kind !== "canvas-edit") break
    await new Promise((r) => setTimeout(r, 100))
    lock = await openRun(projectId, "canvas-edit")
  }
  if (!lock) return { status: 409, body: { error: "The agent is busy." } }

  const release = holdRun(lock.id)
  let ok = false
  try {
    const result = await traceTurn(projectId, { name: "canvas edit", turnId: lock.id, input: edits }, () => orchestratorCanvasEdits(projectId, edits, signal))
    ok = true
    if ("error" in result) return { status: 422, body: result }
    return { status: 200, body: result }
  } catch (e) {
    console.error("canvas edit failed", projectId, edits.map((x) => x.eid), e)
    return { status: 500, body: { error: "Couldn't apply that edit." } }
  } finally {
    release()
    await finishRun(lock.id, ok ? "succeeded" : "failed").catch((e) =>
      console.error("releasing canvas-edit lock failed", e)
    )
    if (ok) updatePhones(projectId)
  }
}

export async function handleThemeSwitch(userId: string, projectId: string, themeId: string) {
  const project = await getProjectForUser(projectId, userId)
  if (!project) return { status: 404, body: { error: "Project not found." } }

  const doc = readAppDoc(project.previewScreens)
  const targetTheme = doc.themes?.themes.find((t) => t.id === themeId)
  if (!targetTheme) return { status: 404, body: { error: "That theme doesn't exist." } }

  await traceTurn(projectId, { name: "theme switch", input: targetTheme.name }, () => dbUpdateTheme(projectId, userId, themeId, targetTheme.colors.primary))
  updatePhones(projectId)
  return { status: 200, body: { ok: true, themeId } }
}

/** Runs one repair under the project's run lock; null when the agent is busy with something else. */
async function withRepairLock<T>(projectId: string, work: (runId: string) => Promise<T>): Promise<{ value: T } | null> {
  const lock = await openRun(projectId, "repair")
  if (!lock) return null
  const release = holdRun(lock.id)
  let ok = false
  try {
    const result = await work(lock.id)
    ok = true
    return { value: result }
  } finally {
    release()
    await finishRun(lock.id, ok ? "succeeded" : "failed").catch((e) => console.error("releasing repair lock failed", e))
    if (ok) {
      updatePhones(projectId)
      void syncBackendSchema(projectId)
    }
  }
}

const repairFailure = (e: unknown) => ({
  status: 500,
  body: { error: e instanceof AgentConfigError ? "The AI agent isn't configured on the server yet." : "Couldn't repair that file." },
})

async function repairUnderLock(projectId: string, path: string, message: string) {
  return withRepairLock(projectId, (runId) =>
    traceTurn(projectId, { name: "repair", turnId: runId, input: `${path}\n${message}` }, async (turn) => {
      const result = await withUsageContext({ runId, projectId, step: "repair" }, () => repairFile(silentRun(projectId, runId), projectId, path, message))
      turn.set({ output: result })
      return result
    })
  )
}

export async function handleRepairFile(userId: string, projectId: string, path: string, message: string) {
  const [project] = await db
    .select({ id: projects.id, currentVersion: projects.currentVersion })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return { status: 404, body: { error: "Project not found." } }

  if (!claimRepairAttempt(projectId, project.currentVersion, path)) {
    return { status: 200, body: { fixed: false, reason: "already_tried" } }
  }

  try {
    const run = await repairUnderLock(projectId, path, message)
    if (!run) return { status: 409, body: { error: "The agent is busy." } }
    return { status: 200, body: run.value && !("stuck" in run.value) ? { fixed: true, ...run.value } : { fixed: false } }
  } catch (e) {
    console.error("repair failed", projectId, path, e)
    return repairFailure(e)
  }
}

/** The two chat messages that tell the person what "Fix this error" did, saved so they are still there after a reload. */
async function fixChatMessages(projectId: string, errorMessage: string, reply: string) {
  const asked = await saveUserMessage(projectId, `Fix this error from my phone: ${errorMessage}`)
  const answered = await saveMessage(projectId, { sender: "assistant", kind: "standard", text: reply })
  return [asked, answered]
}

/** "Fix this error" for one error the phone reported: the same repair as a crash in the preview, at most twice per error. The outcome is posted in the chat. */
export async function handleFixDeviceError(userId: string, projectId: string, errorId: number) {
  const target = await getDeviceErrorFix(userId, projectId, errorId)
  if (!target) return { status: 404, body: { error: "Error not found." } }
  const done = async (body: Record<string, unknown>, reply: string) => ({ status: 200, body: { ...body, messages: await fixChatMessages(projectId, target.message, reply) } })

  if (target.attempts >= MAX_FIX_ATTEMPTS) {
    return done({ fixed: false, reason: "gave_up" }, `I've already tried to fix this twice. ${target.note ?? ""} Tell me what should happen instead and I'll take another look.`.replace("  ", " "))
  }
  if (!target.path) {
    return done({ fixed: false, reason: "not_found" }, "I couldn't tell which file this error comes from. Tell me which screen it happens on and what you were doing, and I'll look again.")
  }

  try {
    await countFixAttempt(errorId)
    // Where it happened is part of the problem: a layout that breaks only on a small phone or at a large text size needs a fix that works there.
    const run = await repairUnderLock(projectId, target.path, target.seenOn ? `${target.message}\n(Reported by a phone: ${target.seenOn}.)` : target.message)
    if (!run) {
      await uncountFixAttempt(errorId)
      return { status: 409, body: { error: "The agent is busy." } }
    }
    const result = run.value
    if (result && "stuck" in result) {
      const note = result.stuck.slice(0, 400)
      await noteFix(errorId, note)
      return done({ fixed: false, reason: "stuck" }, note)
    }
    if (!result) {
      await noteFix(errorId, "The agent found nothing to change.")
      return done({ fixed: false, reason: "no_change" }, "I looked at the code but found nothing to change for this error.")
    }
    await markFixed(errorId, `Changed ${result.path}.`)
    return done({ fixed: true, ...result }, `I changed ${result.path} to stop this error. Rebuild and reopen the app on your phone to check it.`)
  } catch (e) {
    console.error("device error fix failed", projectId, errorId, e)
    return repairFailure(e)
  }
}
