// Whole-app eval: runs the real planner and generation pipeline on each prompt in eval/apps.ts against a throwaway
// project row (deleted afterwards, unless --owner keeps it in that account's projects), then scores the result
// (eval/score-app.ts). LIVE runs spend model credits; --replay re-scores a saved run for free.
//
// Usage:
//   node --env-file=.env --import tsx scripts/eval-apps.ts [--only social-feed,group-chat] [--concurrency 2] [--screens 4] [--owner <email>]
//   node --env-file=.env --import tsx scripts/eval-apps.ts --adopt eval/runs/apps-<timestamp> --owner <email>   (free: saved apps become that account's projects)
//     --set core          the fixed comparison set (eval/apps.ts CORE_APPS)
//     --repeat 2          build each app that many times: one build says little about a change
//     --plans <run dir>   build the plans saved in that run instead of planning again, to compare only what follows the plan
//     --label <name>      what this run tries, kept in the history
//   node --env-file=.env --import tsx scripts/eval-apps.ts --replay eval/runs/apps-<timestamp>
//     --features          also has the feature tester try the saved apps (LIVE, but far cheaper than a build)
//   node --env-file=.env --import tsx scripts/eval-apps.ts --replay eval/runs/apps-<timestamp> --shots <dir>   (free: renders the saved screens with the current kit)
//   node --env-file=.env --import tsx scripts/eval-apps.ts --history      (the trend across live runs, free)

import { execFileSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

import { eq, sum } from "drizzle-orm"

import { db, llmUsage, projects, users } from "@/db"
import { saveMessage, saveUserMessage } from "@/lib/agent/history"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppPlan } from "@app/shared/agent/types"
import { buildFromPrompt } from "./build-from-prompt"
import { usageFlushed } from "@/lib/usage/record"
import { withUsageContext } from "@/lib/usage/context"
import { APP_PROMPTS, CORE_APPS, type AppPrompt } from "../eval/apps"
import { testFeatures, type FeatureResult } from "../eval/feature-tester"
import { formatHistory, summarize, type RunSummary } from "../eval/history"
import { buildAttempts, scoreApp, withFeatures, withFlows, type AppScore } from "../eval/score-app"
import { routesOf, runFlows } from "../src/services/verify/flows"
import { workspaceFromDoc } from "../src/services/verify/workspace"
import { shootApp } from "../eval/shoot-app"

type Saved = { prompt: AppPrompt; plan: AppPlan | null; doc: AppDoc; stats: Stats; features?: FeatureResult[] | null }
type Stats = { ms: number; attempts: number; firstPassScreens: number; flowRepairs?: number; costInr?: number; errors: string[]; failures?: { n: number; failedAt?: string; diagnostics?: string }[] }
type Row = { id: string; family: string; score: AppScore; stats: Stats }

const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const HISTORY_FILE = path.join(process.cwd(), "eval", "history.jsonl")
const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8" }).trim()

function recordRun(rows: Row[]) {
  let commit = "unknown"
  let dirty = false
  try {
    commit = git("rev-parse", "--short", "HEAD")
    dirty = git("status", "--porcelain").length > 0
  } catch {
    // Not a git checkout: the run is still worth recording.
  }
  appendFileSync(HISTORY_FILE, JSON.stringify(summarize(rows, { at: new Date().toISOString(), commit, dirty, label: arg("--label") })) + "\n")
}

const secs = (ms: number) => `${(ms / 1000).toFixed(0)}s`

/** The account whose projects list gets the built apps (--owner <email>); without it each app is thrown away after scoring. */
async function ownerId(): Promise<string | null> {
  const email = arg("--owner")
  if (!email) return null
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)
  if (!user) throw new Error(`No account with the email given to --owner in this database.`)
  return user.id
}

const projectId = (app: AppPrompt) => `eval-${app.id}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

class OutOfCredit extends Error {}

async function costOf(projectId: string): Promise<number> {
  await usageFlushed()
  const [row] = await db.select({ inr: sum(llmUsage.costInr).mapWith(Number) }).from(llmUsage).where(eq(llmUsage.projectId, projectId))
  return row?.inr ?? 0
}

async function runLive(app: AppPrompt, userId: string | null, given?: AppPlan): Promise<Saved> {
  const id = projectId(app)
  const t0 = Date.now()
  await db.insert(projects).values({ id, userId, name: app.id, prompt: app.prompt, description: app.prompt.slice(0, 280), status: "draft", engine: "verified" })
  if (userId) console.log(`${app.id}: kept as project ${id}`)
  try {
    const { plan, doc, events } = await withUsageContext({ projectId: id }, () => buildFromPrompt(id, app.prompt, given))
    // What an empty wallet leaves half built says nothing about the generator, and neither would the apps after it.
    if (/\b402\b/.test([...events.flatMap((e) => (e.type === "error" ? [e.message] : [])), ...doc.screens.map((s) => s.error ?? "")].join(" "))) throw new OutOfCredit("The AI gateway's wallet is empty.")
    const attempts = events.filter((e) => e.type === "attempt")
    const building = buildAttempts(events)
    const errors = events.flatMap((e) => (e.type === "error" ? [e.message] : []))
    // Kept so a screen that fails its repair budget can be diagnosed from the saved run, without paying for another one.
    const failures = attempts.filter((a) => !a.ok).map((a) => ({ n: a.n, failedAt: a.failedAt, diagnostics: a.diagnostics }))
    return { prompt: app, plan, doc, stats: { ms: Date.now() - t0, attempts: attempts.length, firstPassScreens: building.filter((a) => a.n === 1 && a.ok).length, flowRepairs: attempts.length - building.length, costInr: await costOf(id), errors, failures } }
  } finally {
    // Cascades to the project's messages, runs and snapshots.
    if (!userId) await db.delete(projects).where(eq(projects.id, id))
  }
}

/** Gives an account a project for each app saved in a run directory, so a past test build can be opened in the workspace. */
async function adopt(dir: string, userId: string) {
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const s = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Saved
    const id = projectId(s.prompt)
    const screens = s.doc.screens.filter((x) => x.state === "ready").length
    await db.insert(projects).values({ id, userId, name: s.prompt.id, prompt: s.prompt.prompt, description: s.prompt.prompt.slice(0, 280), status: "ready", engine: "verified", previewScreens: s.doc, screensCount: screens })
    await saveUserMessage(id, s.prompt.prompt)
    if (s.plan) await saveMessage(id, { sender: "assistant", kind: "plan", text: s.plan.summary, plan: s.plan })
    console.log(`${s.prompt.id}: project ${id} (${screens} screens)`)
  }
}

/** Scores a built app, playing its plan's user flows on the saved result (free: no model calls). */
async function scoreSaved(saved: Pick<Saved, "plan" | "doc" | "features">, expects: AppPrompt["expects"]): Promise<AppScore> {
  const flows = saved.plan?.flows ?? []
  const played = flows.length ? await runFlows(workspaceFromDoc(saved.doc), flows, routesOf(saved.doc.screens)) : null
  return withFeatures(withFlows(scoreApp(saved.plan, saved.doc, expects), played), saved.features ?? null)
}

/** Has the tester try what the prompt asked for. A gateway outage leaves the app without a feature score, not with a bad one. */
async function tryFeatures(app: AppPrompt, doc: AppDoc): Promise<FeatureResult[] | null> {
  if (!doc.screens.some((s) => s.state === "ready")) return null
  return testFeatures(workspaceFromDoc(doc), app.features, routesOf(doc.screens)).catch((e) => {
    console.warn(`${app.id}: features not tried`, e instanceof Error ? e.message : e)
    return null
  })
}

function report(rows: Row[]) {
  // An app that lost a screen to the gateway can't be judged on it, so it is neither a pass nor a fail.
  const inconclusive = rows.filter((r) => !r.score.misses.length && r.score.gatewayLost.length).length
  const passed = rows.filter((r) => !r.score.misses.length && !r.score.gatewayLost.length).length
  console.log(`\nApps meeting every expectation   ${passed}/${rows.length - inconclusive}${inconclusive ? ` (+${inconclusive} inconclusive: screen lost to a gateway error)` : ""}`)
  const built = rows.reduce((s, r) => s + r.score.screensReady, 0)
  const planned = rows.reduce((s, r) => s + r.score.screensPlanned, 0)
  const first = rows.reduce((s, r) => s + r.stats.firstPassScreens, 0)
  console.log(`Screens built                    ${built}/${planned}`)
  console.log(`Screens passing on first attempt ${first}/${planned}`)
  const tried = rows.flatMap((r) => (r.score.features ? [r.score.features] : []))
  if (tried.length) {
    console.log(`Apps where every feature works   ${tried.filter((f) => f.passed === f.total).length}/${tried.length}   <- the number to compare`)
    console.log(`Features working                 ${tried.reduce((s, f) => s + f.passed, 0)}/${tried.reduce((s, f) => s + f.total, 0)}`)
  }
  const costs = rows.flatMap((r) => (r.stats.costInr === undefined ? [] : [r.stats.costInr]))
  if (costs.length) console.log(`Cost per app                     ₹${(costs.reduce((s, c) => s + c, 0) / costs.length).toFixed(2)}`)
  const flows = rows.flatMap((r) => (r.score.flows ? [r.score.flows] : []))
  if (flows.length) console.log(`User flows passing               ${flows.reduce((s, f) => s + f.passed, 0)}/${flows.reduce((s, f) => s + f.total, 0)}`)
  console.log(`Total verified model calls       ${rows.reduce((s, r) => s + r.stats.attempts, 0)}`)
  const sum = (pick: (d: AppScore["design"]) => number) => rows.reduce((s, r) => s + pick(r.score.design), 0)
  console.log(`Design: built from @/kit ${sum((d) => d.kitScreens)}/${built}, image-led ${sum((d) => d.imageLedScreens)}/${built}, hard-coded colors ${sum((d) => d.hardcodedColors)}, art-directed apps ${rows.filter((r) => r.score.design.artDirected).length}/${rows.length}, list screens on ListScreen ${sum((d) => d.listScreens)}, layout violations ${sum((d) => d.layoutViolations.length)}\n`)
  for (const r of rows) {
    const mark = r.score.misses.length ? "✗" : r.score.gatewayLost.length ? "?" : "✓"
    console.log(`${mark} ${r.id.padEnd(18)} ${r.family.padEnd(12)} screens ${r.score.screensReady}/${r.score.screensPlanned} · ${secs(r.stats.ms)}`)
    const lost = r.score.gatewayLost.map((id) => `gateway error: screen "${id}" not built`)
    for (const m of [...r.score.misses, ...lost, ...r.stats.errors]) console.log(`    - ${m}`)
  }
}

async function main() {
  if (args.includes("--history")) {
    const runs = existsSync(HISTORY_FILE) ? readFileSync(HISTORY_FILE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as RunSummary) : []
    console.log(formatHistory(runs))
    return
  }
  const owner = await ownerId()
  const adopting = arg("--adopt")
  if (adopting) {
    if (!owner) throw new Error("--adopt needs --owner <email>.")
    await adopt(path.resolve(adopting), owner)
    return
  }
  const replay = arg("--replay")
  if (replay) {
    const dir = path.resolve(replay)
    const shots = arg("--shots")
    if (shots) {
      for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
        const saved = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Saved
        console.log(saved.prompt.id, (await shootApp(saved.prompt.id, saved.plan, saved.doc, path.resolve(shots))).length, "screens")
      }
      return
    }
    const rows: Row[] = []
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const s = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Saved
      const app = APP_PROMPTS.find((p) => p.id === s.prompt.id) ?? s.prompt
      if (args.includes("--features")) {
        s.features = await tryFeatures(app, s.doc)
        writeFileSync(path.join(dir, f), JSON.stringify(s))
      }
      rows.push({ id: f.replace(/\.json$/, ""), family: app.family, score: await scoreSaved(s, app.expects), stats: s.stats })
    }
    report(rows)
    return
  }

  const only = arg("--set") === "core" ? CORE_APPS : arg("--only")?.split(",")
  const plans = arg("--plans")
  const planFor = (key: string): AppPlan | undefined => {
    if (!plans) return undefined
    const plan = (JSON.parse(readFileSync(path.join(path.resolve(plans), `${key}.json`), "utf8")) as Saved).plan
    if (!plan) throw new Error(`${key}.json in ${plans} has no plan to build.`)
    return plan
  }
  const repeat = Math.max(1, Number(arg("--repeat")) || 1)
  const maxScreens = Number(arg("--screens")) || 0
  const apps = APP_PROMPTS.filter((p) => !only || only.includes(p.id)).map((p) => (maxScreens ? { ...p, prompt: `${p.prompt} Use at most ${maxScreens} screens.`, expects: { ...p.expects, minScreens: Math.min(p.expects.minScreens, maxScreens) } } : p))
  if (!apps.length) throw new Error(`No prompt matches --only ${only?.join(",")}`)
  // "marketplace", then "marketplace-2": every app is built once before any is built again.
  const queue = Array.from({ length: repeat }, (_, n) => apps.map((app) => ({ app, key: n ? `${app.id}-${n + 1}` : app.id }))).flat()
  const outDir = path.join(process.cwd(), "eval", "runs", `apps-${Date.now()}`)
  mkdirSync(outDir, { recursive: true })
  const concurrency = Math.max(1, Number(arg("--concurrency") ?? 2))
  console.log(`${queue.length} app(s) · concurrency ${concurrency} · saving to ${outDir}`)

  const rows: Row[] = []
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { app, key } = next
      try {
        const saved = await runLive(app, owner, planFor(key))
        saved.features = await tryFeatures(app, saved.doc)
        writeFileSync(path.join(outDir, `${key}.json`), JSON.stringify(saved))
        await shootApp(key, saved.plan, saved.doc, path.join(outDir, "shots")).catch((e) => console.warn(`${key}: no screenshots`, e instanceof Error ? e.message : e))
        rows.push({ id: key, family: app.family, score: await scoreSaved(saved, app.expects), stats: saved.stats })
        console.log(`done ${key}`)
      } catch (e) {
        if (e instanceof OutOfCredit) throw e
        console.error(`${key} failed:`, e instanceof Error ? e.message : e)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
  rows.sort((a, b) => a.id.localeCompare(b.id))
  report(rows)
  if (rows.length) recordRun(rows)
}

void main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
