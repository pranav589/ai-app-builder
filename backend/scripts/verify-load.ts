// Verify throughput under load, with no model calls: replays saved eval apps (eval/runs/*) through the real gates
// (parse, policy, tsc, render, responsive) as if several projects were building at once. Each "project" re-verifies
// its screens AI_SCREEN_CONCURRENCY at a time (a one-line change per screen), all projects in parallel.
//
//   node --env-file=.env --import tsx scripts/verify-load.ts [projects=4] [screensPerProject=4] [edits=0]
//
// The projects verify as builds do (background: they yield to edits). With edits > 0, one more app is checked that many
// times meanwhile, one at a time, as a person's edit would be, and its wait is printed separately. LOAD_AS_BUILD=0
// runs the projects with no priority, as before builds yielded, to compare.
//
// Prints wall time, verifies per minute, per-verify latency including the wait for a free gate, and roughly how much
// system memory the run took (the drop in free memory, so other programs add noise). VERIFY_CONCURRENCY sets gate width.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { verifyChange } from "../src/services/verify/pipeline"
import { workspaceFromDoc } from "../src/services/verify/workspace"
import { warmRenderGate } from "../src/services/verify/gates/render"
import { withUsageContext } from "../src/services/usage/context"

const projects = Number(process.argv[2]) || 4
const screensEach = Number(process.argv[3]) || 4
const edits = Number(process.argv[4]) || 0
const asBuild = process.env.LOAD_AS_BUILD !== "0"
const perProject = Math.max(1, Math.min(6, Number(process.env.AI_SCREEN_CONCURRENCY) || 3))

const runsDir = path.join(import.meta.dirname, "../eval/runs")
const apps = fs
  .readdirSync(runsDir)
  .filter((dir) => fs.statSync(path.join(runsDir, dir)).isDirectory())
  .sort()
  .reverse()
  .flatMap((dir) => fs.readdirSync(path.join(runsDir, dir)).filter((f) => f.endsWith(".json")).map((f) => path.join(runsDir, dir, f)))
  .map((file) => ({ name: path.basename(file, ".json"), doc: readAppDoc(JSON.parse(fs.readFileSync(file, "utf8")).doc) }))
  .filter((a) => a.doc.files && a.doc.screens.some((s) => s.path && s.code))
  .slice(0, projects + (edits ? 1 : 0))

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0

async function main() {
  if (apps.length < projects) console.warn(`only ${apps.length} usable eval apps`)
  await warmRenderGate()
  const latencies: number[] = []
  let passed = 0
  const freeBefore = os.freemem()
  let minFree = freeBefore
  const sampler = setInterval(() => (minFree = Math.min(minFree, os.freemem())), 250)
  const t0 = performance.now()
  const editor = edits ? apps.pop()! : undefined
  const editLatencies: number[] = []
  const editing = (async () => {
    if (!editor) return
    const ws = workspaceFromDoc(editor.doc)
    const p = editor.doc.screens.find((s) => s.path && ws.files[s.path])!.path!
    // Let the builds fill the gates first.
    await new Promise((r) => setTimeout(r, 3000))
    for (let n = 0; n < edits; n++) {
      const started = performance.now()
      await verifyChange(ws, { intent: "edit", declined: false, manifestPatch: [], files: [{ path: p, op: "write", content: `${ws.files[p]}\n// edit ${n}\n` }] }, "load-edit")
      editLatencies.push(performance.now() - started)
      await new Promise((r) => setTimeout(r, 1000))
    }
  })()
  await Promise.all(
    apps.map(async (app, i) => withUsageContext({ background: asBuild }, async () => {
      const ws = workspaceFromDoc(app.doc)
      const key = `load-${i}-${app.name}`
      const queue = app.doc.screens.map((s) => s.path!).filter((p) => ws.files[p]).slice(0, screensEach)
      const worker = async () => {
        for (let p = queue.shift(); p; p = queue.shift()) {
          const started = performance.now()
          const v = await verifyChange(ws, { intent: "load test", declined: false, manifestPatch: [], files: [{ path: p, op: "write", content: `${ws.files[p]}\n// load ${Date.now()}\n` }] }, key)
          latencies.push(performance.now() - started)
          if (v.ok) passed++
        }
      }
      await Promise.all(Array.from({ length: perProject }, worker))
    }))
  )
  await editing
  const wall = performance.now() - t0
  clearInterval(sampler)
  const n = latencies.length
  console.log(
    `projects=${apps.length} verifies=${n} passed=${passed} wall=${(wall / 1000).toFixed(1)}s throughput=${((n / wall) * 60_000).toFixed(1)}/min ` +
      `latency p50=${(pct(latencies, 0.5) / 1000).toFixed(1)}s p90=${(pct(latencies, 0.9) / 1000).toFixed(1)}s max=${(Math.max(...latencies) / 1000).toFixed(1)}s memory+${((freeBefore - minFree) / 1e9).toFixed(2)}GB (system free-memory drop, rough)`
  )
  if (editLatencies.length) console.log(`edits=${editLatencies.length} (builds ${asBuild ? "yield" : "do not yield"}) latency p50=${(pct(editLatencies, 0.5) / 1000).toFixed(1)}s max=${(Math.max(...editLatencies) / 1000).toFixed(1)}s`)
  process.exit(0)
}

void main()
