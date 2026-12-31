import { and, desc, eq } from "drizzle-orm"

import { db, messages, projects, type AgentRunRow } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { AgentConfigError } from "./config"
import { addRequestedPackages } from "./add-packages"
import { packagesInMessage } from "./package-mentions"
import { latestPlan, NEW_SCREEN_NUDGE, prebuildFoundation, routeMessage, runGeneration, runPlanning, runVerifiedEdit, setPhase } from "./orchestrator"
import { createEventSink, finishRun, holdRun, type RunInput } from "./run-store"
import { asksForFullRebuild, asksForRetry, failedScreens } from "./retry-screens"
import { DEFAULT_BACKEND_PROVIDER, parseServices } from "@app/shared/app-backend/providers"
import { syncBackendSchema } from "@/lib/app-backend/backend.service"
import { getProvider } from "@/lib/app-backend/registry"
import type { AgentPhase } from "@app/shared/agent/types"
import type { EditRequest } from "./protocol"
import type { LiveRun } from "./registry"
import { checkRequestedApis } from "./api-gate"
import { logTiming } from "../timing"
import { traceSpan, traceTurn, type SpanHandle } from "../tracing/context"
import { reportError } from "../ops/monitoring"
import { ChangeTooLongError } from "../verify/retry"
import { nothingWaived, withUsageContext } from "../usage/context"
import { updatePhones } from "../device/device.service"
import { chargeRun, freeRepairCount } from "../credits/credits.service"
import { pendingJobCount } from "../image-jobs/queue"
import { gatewayRendersFirst } from "../imagekit/generate"

export function friendlyError(e: unknown) {
  if (e instanceof AgentConfigError) return "The AI agent isn't configured on the server yet."
  if (e instanceof ChangeTooLongError) return "That change is too big to make in one go. Please ask for it in smaller parts, for example one or two screens at a time."
  const msg = e instanceof Error ? e.message : String(e)
  if (/model not found|not deployed|inaccessible/i.test(msg))
    return "The configured AI model isn't available on the AI provider. Check AI_MODEL."
  if (/timeout|timed out|ETIMEDOUT/i.test(msg)) return "The AI provider took too long to respond. Please try again."
  // Our own wallet at the provider is empty: trying again changes nothing until it is topped up.
  if (/\b402\b|insufficient balance/i.test(msg)) return "The AI service is unavailable right now. Please try again later."
  if (/rate limit|429/i.test(msg)) return "The AI provider is busy right now. Please try again in a minute."
  if (/401|403|api key|unauthorized/i.test(msg)) return "The AI provider rejected our credentials."
  return "Something went wrong while the agent was working. Please try again."
}

/**
 * Runs one agent run, already claimed by the dispatcher, to the end. Everything is persisted as it goes, so the
 * browser can come and go.
 */
export function executeRun(row: AgentRunRow): Promise<void> {
  const input = row.input as RunInput
  return traceTurn(row.projectId, { name: input.task === "plan" ? "message" : input.task, turnId: row.id }, async (turn) => {
    // Not waited for: the trace must not add to the run's time.
    void latestUserMessage(row.projectId).then((text) => turn.set({ input: text })).catch(() => {})
    await runToEnd(row, turn)
  })
}

async function runToEnd(row: AgentRunRow, turn: SpanHandle): Promise<void> {
  const runId = row.id
  turn.set({ queueMs: Date.now() - row.createdAt.getTime(), attrs: { task: (row.input as RunInput).task, action: (row.input as RunInput).action } })
  logTiming(row.projectId, "run-queue-wait", Date.now() - row.createdAt.getTime())

  const projectId = row.projectId
  const input = row.input as RunInput
  const release = holdRun(runId)
  const run = { ...(await createEventSink(runId, projectId)), timeZone: input.timeZone }
  let ok = true
  let failure: string | undefined
  const t0 = Date.now()
  // Filled by whatever fails along the way (usage/context.ts).
  const waived = nothingWaived()
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const s = Date.now()
    try {
      // A build is the one bulk job: its calls and checks yield to edits and replies (limiter.ts).
      return await withUsageContext({ runId, projectId, step: name, waived, background: name === "generation" }, () =>
        traceSpan("step", name, async (span) => {
          const result = await fn()
          span.set({ output: result })
          return result
        })
      )
    } finally {
      logTiming(projectId, name, Date.now() - s)
    }
  }

  try {
    if (input.task === "backend") {
      const provider = getProvider(input.provider ?? DEFAULT_BACKEND_PROVIDER)
      await step("backend-provision", () => provider.provision(run, projectId, input.userId!, parseServices(provider.id, input.services)))
    } else if (input.task === "plan") {
      // The fast router (Phase 8): a verified project with a built app gets
      // most chat messages classified and handled without the slow planner
      // call. Falls through to the planner for everything it isn't sure
      // about, exactly as if this didn't run.
      // "Retry" after a build that lost screens is a build, whatever the planner would make of it: the screens
      // that failed are known, and leaving it to the model to call a tool once left the chat saying "rebuilding" with nothing rebuilt.
      // A package the person named outright (a link, an install command) is added whichever way the message is handled.
      await step("packages", () => addMentionedPackages(run, projectId))
      let handled: boolean
      if (await step("retry-check", () => retryRequested(projectId))) {
        await step("generation", () => runGeneration(run, projectId))
        handled = true
      } else ({ handled } = await step("router", () => routeMessage(run, projectId)))
      if (!handled) {
        // A broken API is reported before anything is planned; a working one is shown to the planner.
        const api = await step("api-check", () => checkRequestedApis(run, projectId))
        if (api.blocked) {
          const phase = await fallbackPhase(projectId, "plan")
          await setPhase(projectId, phase)
          run.emit({ type: "phase", phase })
          return
        }
        const hasAssistant = await db
          .select({ id: messages.id })
          .from(messages)
          .where(and(eq(messages.projectId, projectId), eq(messages.sender, "assistant")))
          .limit(1)
        const { approved, edit } = await step("planning", () => runPlanning(run, projectId, { first: hasAssistant.length === 0, apiSamples: api.samples }))
        if (approved) await step("generation", () => runGeneration(run, projectId))
        // A plan waiting for approval: its foundation starts now, in the background, so approving it is quicker.
        else if (!edit) void prebuildFoundation(projectId, run.timeZone).catch((e) => console.warn("prebuilding the foundation failed", projectId, e))
        // Changes to built screens skip the plan and the full build.
        else if (edit) {
          const { needsPlan } = await step("edit", () => dispatchEdit(run, projectId, edit, { escalate: true }))
          // It needed a new screen after all: plan it (once), then build just that.
          if (needsPlan) {
            const again = await step("planning-retry", () => runPlanning(run, projectId, { first: false, nudge: NEW_SCREEN_NUDGE, apiSamples: api.samples }))
            if (again.approved) await step("generation", () => runGeneration(run, projectId))
            else if (again.edit) await step("edit", () => dispatchEdit(run, projectId, again.edit!))
          }
        }
      }
    } else {
      await step("generation", () => runGeneration(run, projectId))
    }
  } catch (e) {
    ok = false
    failure = e instanceof Error ? e.message : String(e)
    console.error("agent run failed", projectId, runId, e)
    turn.set({ status: "error", error: failure })
    reportError(e)
    const fallback = await fallbackPhase(projectId, input.task).catch((): AgentPhase => "draft")
    await setPhase(projectId, fallback).catch(() => {})
    run.emit({ type: "phase", phase: fallback })
    run.emit({ type: "error", message: friendlyError(e), retryable: true, free: true })
  } finally {
    release()
    // Free the project before "done" reaches the browser, so its next message is accepted.
    await traceSpan("db", "finish run", () => finishRun(runId, ok ? "succeeded" : "failed", failure)).catch((e) => console.error("finishing agent run failed", runId, e))
    // Builds and edits alike can change the data model or its access rules; a connected database follows.
    if (ok) {
      const t = Date.now()
      await traceSpan("step", "sync-backend-schema", () => syncBackendSchema(projectId))
      logTiming(projectId, "sync-backend-schema", Date.now() - t)
    }
    // Charged before "done" so the browser's balance refresh sees the charge. Only work that succeeded is billed.
    const used = ok ? await traceSpan("step", "charge credits", async (span) => {
      const credits = await chargeRun(runId, projectId, waived)
      span.set({ output: { credits } })
      return credits
    }).catch((e) => (console.error("charging credits failed", runId, e), reportError(e), 0)) : 0
    // Shown so the user sees what the "repairs are free" promise saved them.
    const freeRepairs = ok ? await freeRepairCount(runId).catch(() => 0) : 0
    const failedWork = ok && (waived.all || waived.screens.size > 0)
    // Photos still rendering are charged when they finish; say so only where they are paid for (the gateway renders them).
    const photosPending = ok && gatewayRendersFirst() ? await pendingJobCount(projectId).catch(() => 0) : 0
    if (used || freeRepairs || failedWork || photosPending)
      run.emit({ type: "credits", used, freeRepairs, ...(failedWork && { failedWork }), ...(photosPending && { photosPending }) })
    run.emit({ type: "done" })
    await run.close()
    logTiming(projectId, `run total (task=${input.task} action=${input.action})`, Date.now() - t0, ok ? "ok" : "failed")
    if (ok) updatePhones(projectId)
  }
}


async function latestUserMessage(projectId: string): Promise<string | undefined> {
  const [row] = await db.select({ text: messages.text }).from(messages).where(and(eq(messages.projectId, projectId), eq(messages.sender, "user"))).orderBy(desc(messages.createdAt)).limit(1)
  return row?.text
}

/** The latest message only asks for another go, and the app has screens that failed to build or the message names the whole app (and a plan to build from). */
async function retryRequested(projectId: string): Promise<boolean> {
  const [last] = await db.select({ sender: messages.sender, text: messages.text }).from(messages).where(eq(messages.projectId, projectId)).orderBy(desc(messages.createdAt)).limit(1)
  if (last?.sender !== "user" || !asksForRetry(last.text)) return false
  const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!failedScreens(readAppDoc(project?.previewScreens).screens).length && !asksForFullRebuild(last.text)) return false
  return (await latestPlan(projectId)) !== null
}

/** Adds the packages the latest message names, once the app exists (before that, the plan carries them). */
async function addMentionedPackages(run: LiveRun, projectId: string) {
  const [last] = await db.select({ sender: messages.sender, text: messages.text }).from(messages).where(eq(messages.projectId, projectId)).orderBy(desc(messages.createdAt)).limit(1)
  if (last?.sender !== "user") return
  const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!readAppDoc(project?.previewScreens).screens.some((s) => s.state === "ready")) return
  await addRequestedPackages(run, projectId, packagesInMessage(last.text))
}

/** Sends an edit through the change gateway. */
async function dispatchEdit(run: LiveRun, projectId: string, edit: EditRequest, opts: { escalate?: boolean } = {}) {
  await addRequestedPackages(run, projectId, edit.packages)
  return runVerifiedEdit(run, projectId, edit, opts)
}

/** Where a failed run leaves the project. */
async function fallbackPhase(projectId: string, task: RunInput["task"]): Promise<AgentPhase> {
  if (task === "backend") {
    const [p] = await db.select({ status: projects.status }).from(projects).where(eq(projects.id, projectId)).limit(1)
    return (p?.status as AgentPhase) ?? "ready"
  }
  const [project] = await db
    .select({ previewScreens: projects.previewScreens })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
  const plan = await latestPlan(projectId)
  const screens = readAppDoc(project?.previewScreens).screens
  if (task === "generate" || plan) return screens.some((s) => s.state === "ready") && task !== "generate" ? "ready" : "awaiting_approval"
  return "draft"
}
