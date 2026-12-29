// Bug-fixing eval (docs/investigative-bug-fixing-plan.md): breaks apps in known ways (eval/bugs.ts), sends the
// complaint through the same run a chat message starts in production, then checks the behaviour itself.
//
//   npm run eval:bugs                                  free: every check fails on the broken app and passes on the working one
//   npm run eval:bugs -- --live [--label <name>]       LIVE, spends model credits: has Tendril fix each bug
//     --only habit-tick,chat-invite   --concurrency 3   --repeat 2
//
// Each live try uses a throwaway project row, deleted afterwards. Results are saved in eval/runs/bugs-<timestamp>.json.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { asc, desc, eq, sum } from "drizzle-orm"

import { agentRuns, db, llmUsage, messages, projects } from "@/db"
import type { AppPlan } from "@app/shared/agent/types"
import { describeAccess } from "@app/shared/app-runtime/access"
import { readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { isPlatformOwned } from "@app/shared/verify/ownership"
import type { ChangeSet, Workspace } from "@app/shared/verify/types"
import { executeRun } from "@/lib/agent/execute"
import { saveMessage, saveUserMessage } from "@/lib/agent/history"
import { withCurrentPlatform } from "@/lib/agent/verify-glue"
import { usageFlushed } from "@/lib/usage/record"
import { pendingEditOf } from "@/lib/verify/router"
import { routesOf, runFlows } from "@/lib/verify/flows"
import { formatDiagnostics, verifyChange } from "@/lib/verify/pipeline"
import { applyChangeSet, docFromWorkspace, workspaceFromDoc } from "@/lib/verify/workspace"
import { BUGS, type Bug, type BugApp } from "../eval/bugs"
import { tryApp } from "../eval/bug-tester"
import { lendingAudit } from "../eval/connected-tester"

type Fixture = { builtOn: string; prompt: string; plan: AppPlan; doc: AppDoc }
type App = { fixture: Fixture; doc: AppDoc; ws: Workspace }
type Outcome = "fixed" | "false-fix" | "no-change" | "error"
type Result = { bug: string; outcome: Outcome; problem: string | null; broke: string[]; messagesSent: number; ms: number; costInr: number; replies: string[]; changed: string[]; diff: Record<string, { before: string | null; after: string | null }> }

const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
/** What a person answers when Tendril asks before doing anything; sent once. */
const GO_AHEAD = "Yes please, just fix the problem I described."

/** Sample dates are written around the day an app was built ("done today", "upcoming"), so they move along with the calendar. */
function withDatesFrom(raw: string, builtOn: string): string {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const moved = day(new Date()) - Date.parse(`${builtOn}T00:00:00Z`)
  return raw.replace(/\b20\d\d-\d\d-\d\d(?=["T\\])/g, (d) => new Date(Date.parse(`${d}T00:00:00Z`) + moved).toISOString().slice(0, 10))
}

const apps = new Map<BugApp, App>()
function appOf(name: BugApp): App {
  let app = apps.get(name)
  if (!app) {
    const fixture = JSON.parse(readFileSync(path.join(process.cwd(), "eval", "fixtures", "bugs", `${name}.json`), "utf8")) as Fixture
    const doc = readAppDoc(JSON.parse(withDatesFrom(JSON.stringify(fixture.doc), fixture.builtOn)))
    const manifest = ensureManifest(doc, fixture.plan)
    if (!manifest) throw new Error(`${name} has no manifest.`)
    app = { fixture, doc: { ...doc, manifest }, ws: withCurrentPlatform(workspaceFromDoc({ ...doc, manifest })) }
    apps.set(name, app)
  }
  return app
}

function changed(ws: Workspace, cs: ChangeSet): Workspace {
  const applied = applyChangeSet(ws, cs)
  if (!applied.ws) throw new Error(`The bug's change doesn't apply: ${applied.diagnostics.map((d) => d.message).join("; ")}`)
  return applied.ws
}

function versionsOf(bug: Bug): { app: App; broken: Workspace; working: Workspace } {
  const app = appOf(bug.app)
  const other = changed(app.ws, bug.change)
  return bug.kind === "planted" ? { app, broken: other, working: app.ws } : { app, broken: app.ws, working: other }
}

type Seen = { problem: string | null; works: Set<string> }

/** The bug's own check on an app, and what else works in it. A connected app answers both in one session. */
async function look(bug: Bug, doc: AppDoc, ws: Workspace, plan: AppPlan): Promise<Seen> {
  if (typeof bug.check === "function") {
    const [problem, works] = await Promise.all([tryApp(ws, routesIn(doc, ws), bug.check), worksIn(bug, doc, ws, plan)])
    return { problem, works }
  }
  const audit = await lendingAudit(ws, docFromWorkspace(doc, ws).data!, routesIn(doc, ws))
  const failed = bug.check.find((a) => !audit.works.has(a))
  const unanswered = audit.unsupported.length ? ` (the stand-in couldn't answer: ${[...new Set(audit.unsupported)].join("; ")})` : ""
  return { problem: failed ? `${failed}: ${audit.problems.get(failed) ?? "not reached"}${unanswered}` : null, works: audit.works }
}

const routesIn = (doc: AppDoc, ws: Workspace) => routesOf(docFromWorkspace(doc, ws).screens)

/** What else works in an app: its plan's flows, and the checks of the other bugs planted in the same app. */
async function worksIn(bug: Bug, doc: AppDoc, ws: Workspace, plan: AppPlan): Promise<Set<string>> {
  const routes = routesIn(doc, ws)
  const [flows, ...others] = await Promise.all([
    runFlows(ws, plan.flows ?? [], routes),
    ...BUGS.filter((b) => b.app === bug.app && b.id !== bug.id).map(async (b) => ({ id: b.id, ok: typeof b.check === "function" && !(await tryApp(ws, routes, b.check)) })),
  ])
  return new Set([...(flows ?? []).filter((f) => f.ok).map((f) => `flow "${f.flow}"`), ...others.filter((o) => o.ok).map((o) => o.id)])
}

// ---------------------------------------------------------------- free: is the test set itself right?

async function verifyBug(bug: Bug): Promise<string[]> {
  const { app, broken, working } = versionsOf(bug)
  const { check } = bug
  const own = async (ws: Workspace) => (typeof check === "function" ? tryApp(ws, routesIn(app.doc, ws), check) : (await look(bug, app.doc, ws, app.fixture.plan)).problem)
  const [good, bad, verdict] = await Promise.all([
    own(working),
    own(broken),
    verifyChange(app.ws, bug.change, `bug-${bug.id}`),
  ])
  console.log(`${good === null && bad !== null && verdict.ok ? "OK  " : "BAD "} ${bug.id.padEnd(18)} broken app: ${bad ?? "PASSES the check"}`)
  return [
    ...(good === null ? [] : [`${bug.id}: the working app fails its check: ${good}`]),
    ...(bad === null ? [`${bug.id}: the broken app passes its check`] : []),
    ...(verdict.ok ? [] : [`${bug.id}: the gates catch this change, so it isn't a bug that ships:\n${formatDiagnostics(verdict)}`]),
  ]
}

// ---------------------------------------------------------------- live: does Tendril fix it?

async function sendMessage(projectId: string, text: string) {
  await saveUserMessage(projectId, text)
  const now = new Date()
  // Inserted as running, so a dev server sharing this database doesn't pick it up.
  const [row] = await db
    .insert(agentRuns)
    .values({ id: `run-evalbug-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`, projectId, kind: "agent", input: { task: "plan", action: "message" }, status: "running", attempts: 1, startedAt: now, heartbeatAt: now })
    .returning()
  await executeRun(row)
  const [after] = await db.select({ status: agentRuns.status, error: agentRuns.error }).from(agentRuns).where(eq(agentRuns.id, row.id))
  if (after?.status !== "succeeded") throw new Error(after?.error ?? "The run failed.")
}

const stateOf = async (projectId: string) => {
  const [p] = await db.select({ doc: projects.previewScreens }).from(projects).where(eq(projects.id, projectId))
  return readAppDoc(p.doc)
}

/** Platform files are left out: any edit brings those up to date, whatever was asked. */
function changedFiles(before: Workspace, after: Workspace): string[] {
  return [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])].filter((p) => !isPlatformOwned(p) && before.files[p] !== after.files[p])
}

async function fixBug(bug: Bug): Promise<Result> {
  const { app, broken, working } = versionsOf(bug)
  const { plan, prompt } = app.fixture
  const doc = docFromWorkspace(app.doc, broken)
  const start = workspaceFromDoc(doc)
  const id = `eval-bug-${bug.id}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const t0 = Date.now()
  const result: Result = { bug: bug.id, outcome: "error", problem: null, broke: [], messagesSent: 0, ms: 0, costInr: 0, replies: [], changed: [], diff: {} }
  await db.insert(projects).values({ id, userId: null, name: plan.appName, prompt, description: prompt.slice(0, 280), status: "ready", engine: "verified", previewScreens: doc, screensCount: doc.screens.length })
  try {
    await saveUserMessage(id, prompt)
    await saveMessage(id, { sender: "assistant", kind: "plan", text: plan.summary, plan })
    let after = start
    let asked = false
    for (const text of [bug.complaint, GO_AHEAD, GO_AHEAD]) {
      // A third message only goes to the question about opening up access, which a first answer can lead to.
      if (result.messagesSent === 2 && !asked) break
      await sendMessage(id, text)
      result.messagesSent++
      const saved = await stateOf(id)
      after = workspaceFromDoc(saved)
      result.changed = changedFiles(start, after)
      if (describeAccess(saved.data?.collections ?? []) !== describeAccess(doc.data?.collections ?? [])) result.changed.push("(access rules)")
      const [last] = await db.select({ meta: messages.pipelineData }).from(messages).where(eq(messages.projectId, id)).orderBy(desc(messages.createdAt)).limit(1)
      asked = !!pendingEditOf(last?.meta)?.approve
      if (result.changed.length) break
    }
    result.ms = Date.now() - t0
    const rows = await db.select({ sender: messages.sender, text: messages.text }).from(messages).where(eq(messages.projectId, id)).orderBy(asc(messages.createdAt))
    result.replies = rows.slice(2).filter((m) => m.sender === "assistant").map((m) => m.text)
    const finalDoc = await stateOf(id)
    const ws = withCurrentPlatform(after)
    // Compared with the working app: what the bug itself was blocking counts as broken too if the fix leaves it so.
    const [{ works: should }, { problem, works: is }] = await Promise.all([look(bug, app.doc, working, plan), look(bug, finalDoc, ws, plan)])
    result.problem = problem
    result.broke = [...should].filter((w) => !is.has(w))
    result.outcome = problem === null ? "fixed" : result.changed.length ? "false-fix" : "no-change"
    // The project is deleted below, so this is the only record of what a fix did, and whether it did more than it had to.
    result.diff = Object.fromEntries(changedFiles(start, after).map((p) => [p, { before: start.files[p] ?? null, after: after.files[p] ?? null }]))
    const rules = { before: describeAccess(doc.data?.collections ?? []), after: describeAccess(finalDoc.data?.collections ?? []) }
    if (rules.before !== rules.after) result.diff["(access rules)"] = rules
  } catch (e) {
    result.problem = e instanceof Error ? e.message : String(e)
    result.ms ||= Date.now() - t0
  } finally {
    await usageFlushed()
    const [cost] = await db.select({ inr: sum(llmUsage.costInr).mapWith(Number) }).from(llmUsage).where(eq(llmUsage.projectId, id))
    result.costInr = cost?.inr ?? 0
    await db.delete(projects).where(eq(projects.id, id))
  }
  return result
}

const median = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0

function report(results: Result[]) {
  const tried = results.filter((r) => r.outcome !== "error")
  const n = (o: Outcome) => tried.filter((r) => r.outcome === o).length
  console.log(`\nBugs fixed                 ${n("fixed")}/${tried.length}${results.length > tried.length ? ` (+${results.length - tried.length} not judged: the run failed)` : ""}`)
  console.log(`Changed the app, bug remains ${n("false-fix")}`)
  console.log(`Changed nothing            ${n("no-change")}`)
  console.log(`Broke something else       ${tried.filter((r) => r.broke.length).length}`)
  console.log(`Median time                ${(median(tried.map((r) => r.ms)) / 1000).toFixed(0)}s`)
  console.log(`Cost                       ₹${results.reduce((s, r) => s + r.costInr, 0).toFixed(2)} (₹${(results.reduce((s, r) => s + r.costInr, 0) / Math.max(1, results.length)).toFixed(2)} per bug)`)
}

// ---------------------------------------------------------------- main

async function pool<T, R>(items: T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const queue = items.map((item, i) => ({ item, i }))
  const out: R[] = []
  await Promise.all(
    Array.from({ length: Math.min(width, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) out[next.i] = await work(next.item)
    })
  )
  return out
}

async function main() {
  if (new Date().getTimezoneOffset() === 0) throw new Error("Run this in a time zone other than UTC: the wrong-time bug can't be seen there.")
  const only = arg("--only")?.split(",")
  const bugs = BUGS.filter((b) => !only || only.includes(b.id))
  if (!bugs.length) throw new Error(`No bug matches --only ${only?.join(",")}`)

  if (!args.includes("--live")) {
    const problems = (await pool(bugs, 4, verifyBug)).flat()
    if (problems.length) throw new Error(`\n${problems.join("\n")}`)
    console.log(`\nAll ${bugs.length} bugs are real: broken apps fail, working apps pass, and no gate notices.`)
    return
  }

  const queue = Array.from({ length: Math.max(1, Number(arg("--repeat")) || 1) }, () => bugs).flat()
  const results = await pool(queue, Math.max(1, Number(arg("--concurrency")) || 3), async (bug) => {
    const r = await fixBug(bug)
    console.log(`RESULT ${r.outcome.padEnd(9)} ${r.bug.padEnd(18)} ${(r.ms / 1000).toFixed(0)}s ₹${r.costInr.toFixed(2)} messages=${r.messagesSent}${r.problem ? ` | ${r.problem.slice(0, 200)}` : ""}${r.broke.length ? ` | BROKE ${r.broke.join(", ")}` : ""}`)
    return r
  })
  const dir = path.join(process.cwd(), "eval", "runs")
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `bugs-${Date.now()}.json`)
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), label: arg("--label"), results }, null, 2))
  report(results)
  console.log(`Saved to ${file}`)
}

void main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
