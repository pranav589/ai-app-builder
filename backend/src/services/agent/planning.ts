import { assistant, system } from "@openai/agents"
import { asc, eq } from "drizzle-orm"

import { db, messages, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { usesAi } from "@app/shared/manifest/server"
import { describeToolCalls, type ToolCallLog } from "@/lib/verify/tools"
import { getAgents, heartbeat, runWithTools, streamTextWithTools } from "./agents"
import { AI_BEFORE_BACKEND_NUDGE } from "./ai-needs-backend"
import { designPicked } from "./design-pick"
import { historyToInput } from "./history-to-input"
import { agreedApis, apiQuestionOf, isApiQuestion, testSuggestedApis, type ApiQuestion } from "./api-gate"
import { apiSamplesFor, urlsIn } from "../api-probe/sample"
import { withUsageContext } from "../usage/context"
import { id, latestPlan, loadProject, saveMessage, setPhase } from "./history"
import { decodedPlan, describeUnparsed, planSchema, rolesWithoutSignIn, screenNamesInPlanJsonText, serverIssues } from "./protocol"
import { planInProse, toolCallsToFixedPlan, toolCallsToPlannerReply } from "./tools"
import type { LiveRun } from "./registry"
import { API_ASKED_NUDGE, NEW_SCREEN_NUDGE, ROLES_NEED_SIGN_IN_NUDGE } from "./router"
import type { AgentPhase, AppPlan } from "@app/shared/agent/types"
import { traceSpan } from "../tracing/context"

/** Edit distance with adjacent swaps (Damerau-Levenshtein, optimal string alignment). */
function editDistance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}

const ASK_VERBS = ["add", "create", "build", "need", "want", "include", "insert"]
/** Words that make the screen the place of a change ("add a scroll to this screen"), not the thing added. */
const STOP_WORDS = new Set(
  "to on in at of for from into inside onto within under over this that these those my our your its the current existing same each every".split(" ")
)
const COUNT_WORDS = new Set("a an another one more some two three new extra separate".split(" "))
// One typo allowed: "screeb", "sceen", "scren", "screne".
const isScreenWord = (w: string) => ["screen", "screens"].some((t) => editDistance(w, t) <= 1) || w === "page" || w === "pages"
const isAskVerb = (w: string) => ASK_VERBS.includes(w) || w === "ad" || (w.length >= 4 && ASK_VERBS.some((v) => v.length >= 4 && editDistance(w, v) <= 1))

/**
 * "add a welcome screen", "ad a welcome screeb", "I need a profile page",
 * "create onboarding screens"; not "add a scroll to this screen" or
 * "make the screen darker". The edit instruction is checked too: the planner
 * writes it without typos, even when the person's message had some.
 */
function asksForNewScreen(userText: string, instruction: string) {
  return [userText, instruction].some((text) => {
    const words = text.toLowerCase().split(/[^a-z']+/).filter(Boolean)
    return words.some((w, i) => {
      const isNew = w === "new"
      if (!isAskVerb(w) && !isNew) return false
      let filler = 0
      for (const next of words.slice(i + 1, i + 7)) {
        if (isScreenWord(next)) return true
        if (STOP_WORDS.has(next)) return false
        if (!COUNT_WORDS.has(next) && ++filler > (isNew ? 2 : 3)) return false
      }
      return false
    })
  })
}

/**
 * True when `next` keeps the design and every existing screen's identity
 * (id, name, presentation) as it was, adds at least one screen, and the
 * only way an existing screen's `navigatesTo` differs is by gaining a link
 * to one of the newly added screens -- never dropping or changing a link to
 * one that already existed. That covers the common case of adding a screen
 * that's reached from an existing one (e.g. a gear icon added to an
 * existing screen's header to open the new Settings screen): the existing
 * screen's `keyElements`/`purpose` legitimately change to describe that new
 * link, which would otherwise make this look like a non-additive replan.
 * Those existing-screen changes still rebuild that one screen
 * (screenBuildHash hashes the full spec); this check only decides whether
 * the change builds right away or waits for approval.
 */
export function onlyAddsScreens(prev: AppPlan, next: AppPlan) {
  if (next.screens.length <= prev.screens.length) return false
  if (JSON.stringify(prev.design) !== JSON.stringify(next.design)) return false
  const addedIds = new Set(next.screens.filter((s) => !prev.screens.some((p) => p.id === s.id)).map((s) => s.id))
  const nextById = new Map(next.screens.map((s) => [s.id, s]))
  return prev.screens.every((s) => {
    const n = nextById.get(s.id)
    if (!n || n.presentation !== s.presentation || n.name !== s.name) return false
    const keptOld = n.navigatesTo.filter((id) => !addedIds.has(id))
    const oldTargets = new Set(s.navigatesTo)
    return keptOld.length === s.navigatesTo.length && keptOld.every((id) => oldTargets.has(id))
  })
}

export async function runPlanning(run: LiveRun, projectId: string, opts: { first: boolean; nudge?: string; apiSamples?: string }) {
  const { planner, planFixer } = getAgents()
  const picked = designPicked(projectId)
  if (picked) await traceSpan("step", "wait for the design pick", () => picked)
  const project = await loadProject(projectId)
  // The page loaded before the pick was stored.
  if (picked) run.emit({ type: "design", designDoc: project.designDoc })
  const history = await db
    .select()
    .from(messages)
    .where(eq(messages.projectId, projectId))
    .orderBy(asc(messages.createdAt))
  const recent = history.slice(-40)
  const doc = readAppDoc(project.previewScreens)
  const screens = doc.screens
  const components = Object.keys(doc.files ?? {}).filter((p) => p.startsWith("components/"))
  const hadPlan = history.some((m) => m.plan)
  const prevPlan = await latestPlan(projectId)
  const apiQuestions = history.flatMap((m) => (m.sender === "assistant" ? (apiQuestionOf(m.pipelineData) ?? []) : []))
  const suggestedApis = apiQuestions.flatMap((q) => q.suggestedApis)

  await setPhase(projectId, "planning")
  run.emit({ type: "phase", phase: "planning" })
  run.emit({ type: "status", text: opts.first ? "Reading your request" : "Reading your message" })

  const messageId = id("msg")
  run.emit({ type: "message_start", id: messageId })

  let phaseLabel = opts.first ? "Understanding your idea" : "Thinking"
  let gotText = false
  let lastNames = 0
  const hb = heartbeat(run, () => phaseLabel)

  // Prose and a propose_plan/request_edit/approve_build call arrive on
  // separate channels (output_text_delta vs. a tool call's streamed
  // arguments), unlike the old tagged-text reply -- so there's no tag
  // content to hide from the visible stream any more; every delta is prose.
  let text = ""
  let toolCalls: ToolCallLog = []
  const input = historyToInput(project, recent, screens, components, prevPlan)
  if (run.timeZone) input.push(system(`The person's time zone is ${run.timeZone}.`))
  try {
    if (opts.nudge) input.push(system(opts.nudge))
    if (opts.apiSamples) input.push(system(opts.apiSamples))
    if (apiQuestions.length) input.push(system(API_ASKED_NUDGE))
    if (suggestedApis.length && !prevPlan) input.push(system(await apiSamplesFor("", { agreed: suggestedApis })))
    ;({ text, toolCalls } = await streamTextWithTools(
      planner,
      input,
      (delta) => {
        hb.touch()
        if (!gotText) {
          gotText = true
          run.emit({ type: "status", text: "Writing" })
        }
        run.emit({ type: "text", id: messageId, delta })
      },
      () => run.emit({ type: "status", text: "The AI model didn't answer, trying again" }),
      (partialJson) => {
        const names = screenNamesInPlanJsonText(partialJson)
        if (names.length === 0 && phaseLabel !== "Drafting the app plan") {
          phaseLabel = "Drafting the app plan"
          run.emit({ type: "status", text: phaseLabel })
        } else if (names.length > lastNames) {
          lastNames = names.length
          phaseLabel = `Planning screens: ${names.join(", ")}`
          run.emit({ type: "plan_progress", screens: names })
          run.emit({ type: "status", text: phaseLabel })
        }
      }
    ))
  } finally {
    hb.stop()
  }

  let reply = toolCallsToPlannerReply(toolCalls)
  if (!reply.plan && !reply.planInvalid && !reply.edit) {
    const inline = planInProse(text)
    if (inline) {
      console.warn(`[planner] plan arrived as prose JSON, not a propose_plan call (${inline.plan ? "valid" : "needs fixing"})`)
      text = inline.prose
      reply = { ...reply, plan: inline.plan, planInvalid: !inline.plan }
      toolCalls = [{ name: "propose_plan", args: { plan: inline.raw } }]
    }
  }
  // The editor can only change existing files, so a new screen sent as an
  // edit would be silently dropped. Ask once more for the plan instead.
  const lastUser = [...recent].reverse().find((m) => m.sender === "user")?.text ?? ""
  if (reply.edit && !reply.plan && !opts.nudge && asksForNewScreen(lastUser, reply.edit.instruction)) {
    run.emit({ type: "status", text: "Adding it to the plan" })
    const again = await streamTextWithTools(
      planner,
      [...historyToInput(project, recent, screens, components, prevPlan), system(NEW_SCREEN_NUDGE)],
      () => {}
    ).catch(() => ({ text: "", toolCalls: [] as ToolCallLog }))
    const retried = toolCallsToPlannerReply(again.toolCalls)
    if (retried.plan || retried.planInvalid) reply = retried
  }
  // Without a backend the manifest leaves the AI out, and the screens planned around it would fake it. Roles belong to
  // people who sign in, so without a way to they are left out too.
  const planArgs = (toolCalls.find((c) => c.name === "propose_plan")?.args as { plan?: unknown } | undefined)?.plan
  const cantWork = [
    ...(doc.backend.provider === "local" && reply.plan?.server && usesAi(reply.plan.server) ? [AI_BEFORE_BACKEND_NUDGE] : []),
    ...(reply.plan && rolesWithoutSignIn(planArgs) ? [ROLES_NEED_SIGN_IN_NUDGE] : []),
  ]
  if (cantWork.length) {
    console.warn(`[planner ${projectId}] planned AI without a backend, or roles without sign-in, asking again`)
    const again = await withUsageContext({ repair: true }, () => streamTextWithTools(planner, [...input, assistant(text), system(cantWork.join("\n"))], () => {})).catch(() => null)
    const replied = again && toolCallsToPlannerReply(again.toolCalls)
    if (again && replied && (again.text || replied.plan)) {
      text = again.text
      toolCalls = again.toolCalls
      reply = replied
    }
  }
  // The planner asks about an API in prose, not through a tool (it never called one when tried), so the question is recognised by what
  // it says. Only an app with no plan yet gets one, and the nudge on later turns keeps it from asking twice.
  const askApi = !prevPlan && !reply.plan && !reply.planInvalid && !reply.edit && !reply.approved && isApiQuestion(text)
  let apiQuestion: ApiQuestion | undefined
  if (askApi) {
    run.emit({ type: "status", text: "Testing the data sources" })
    // The model's own bad guess, so the second try isn't billed.
    const askAgain = (note: string) => withUsageContext({ repair: true }, () => streamTextWithTools(planner, [...input, assistant(text), system(note)], () => {})).then((r) => r.text)
    const tested = await testSuggestedApis(text, askAgain)
    text = tested.text
    apiQuestion = { apiQuestion: true, suggestedApis: tested.working }
  }
  let plan = reply.plan
  if (reply.planInvalid) {
    const raw = (toolCalls.find((c) => c.name === "propose_plan")?.args as { plan?: unknown } | undefined)?.plan
    const issues = planSchema.safeParse(decodedPlan(raw)).error?.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`)
    console.warn(`[planner ${projectId}] the plan failed validation: ${issues?.join("; ") || "no propose_plan arguments"}`)
    // A plan sent as text that won't parse: its ends tell a cut-off reply (planner's token limit) from bad escaping.
    if (typeof raw === "string") console.warn(`[planner ${projectId}] the plan arrived as text: ${describeUnparsed(raw)}`)
    run.emit({ type: "status", text: "Tidying up the plan" })
    const fixed = await runWithTools(planFixer, describeToolCalls(toolCalls)).catch(() => ({ text: "", toolCalls: [] as ToolCallLog }))
    plan = toolCallsToFixedPlan(fixed.toolCalls)
    if (!plan) console.warn(`[planner ${projectId}] the plan fixer couldn't repair it either`)
  }
  // The server part (AI, keyed APIs) is left out of the plan when it is malformed; the person asked for it and was told it is there.
  const planned = (toolCalls.find((c) => c.name === "propose_plan")?.args as { plan?: unknown } | undefined)?.plan
  const serverFaults = plan && !plan.server ? serverIssues(planned) : []
  if (serverFaults.length) {
    console.warn(`[planner ${projectId}] the plan's server part was rejected: ${serverFaults.join("; ")}`)
    const fixed = await runWithTools(planFixer, `${describeToolCalls(toolCalls)}\n\nOnly "server" is wrong:\n${serverFaults.join("\n")}`).catch(() => null)
    const server = fixed && toolCallsToFixedPlan(fixed.toolCalls)?.server
    if (plan && server) plan = { ...plan, server }
  }
  if (plan && !plan.flows?.length) console.warn(`[planner ${projectId}] the plan has no playable user flows, so nothing will prove its features work`)

  if (plan?.apis) {
    const given = history.flatMap((m) => (m.sender === "user" ? urlsIn(m.text) : []))
    const apis = agreedApis(plan.apis, [...suggestedApis, ...(prevPlan?.apis ?? []), ...given])
    plan = { ...plan, apis: apis.length ? apis : undefined }
  }

  if (!text && plan) text = "Here's the plan for your app. Approve it to start building, or tell me what to change."
  if (!text && !plan) text = "Sorry, I couldn't put a reply together. Please try again."

  // Same id as the streamed message, so the client swaps it in place.
  // Edits only make sense once there are built screens to change.
  const edit = !plan && reply.edit && screens.some((s) => s.state === "ready") ? reply.edit : null

  const saved = await saveMessage(projectId, {
    id: messageId,
    sender: "assistant",
    kind: plan ? "plan" : "standard",
    text,
    plan: plan ?? undefined,
    meta: edit ? { edit } : apiQuestion,
  })
  run.emit({ type: "message_done", message: saved })

  // The agent's product name usually beats the one guessed from the prompt.
  if (plan && !hadPlan && plan.appName && plan.appName !== project.name) {
    await db.update(projects).set({ name: plan.appName.slice(0, 60) }).where(eq(projects.id, projectId))
    run.emit({ type: "project", name: plan.appName.slice(0, 60) })
  }

  // A revision that only adds screens to a built app is built right away:
  // the existing screens keep their specs, so only the new ones are built.
  const additive = !!plan && prevPlan !== null && screens.some((s) => s.state === "ready") && onlyAddsScreens(prevPlan, plan)
  const approved = additive || (reply.approved && !plan && (hadPlan || !!prevPlan))
  if (!approved) {
    // A reply with no plan (a question, "connect the backend first") leaves nothing to approve.
    const nextPhase: AgentPhase = askApi || (!plan && !prevPlan && !screens.length) ? "draft" : !plan && screens.some((s) => s.state === "ready") ? "ready" : "awaiting_approval"
    await setPhase(projectId, nextPhase)
    run.emit({ type: "phase", phase: nextPhase })
  }
  return { approved, edit }
}
