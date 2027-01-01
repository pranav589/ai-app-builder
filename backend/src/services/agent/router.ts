import { and, desc, eq } from "drizzle-orm"
import { STYLE_PATH } from "@/lib/app-project/kit-style"

import { db, messages } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { TAB_BAR_PATH } from "@app/shared/manifest/tab-bar"
import { pendingEditOf, plainAnswer, resumedInstruction, routerPrompt } from "@/lib/verify/router"
import { toolCallsToRouterReply } from "@/lib/verify/tools"
import { getAgents, runWithTools } from "./agents"
import { describeElement, elementFile, parseElementRef } from "@app/shared/agent/element-context"
import { addRequestedPackages } from "./add-packages"
import { latestPlan, loadProject, saveMessage, setPhase } from "./history"
import { loadRecentChat } from "./recent-chat"
import type { LiveRun } from "./registry"
import { runVerifiedEdit } from "./verified-edit"
import { runThemeEdit } from "./theme-edit"
import { activeThemeOf } from "@app/shared/app-runtime/theme"

/** Sent to the planner when a request turned out to need a new screen. */
export const NEW_SCREEN_NUDGE =
  "The person's latest request may need a new screen, which request_edit cannot do (the editor can only change files that already exist). If it does, reply again: one short sentence saying you are adding it now, then call propose_plan with the full updated plan, every existing screen unchanged and the new screen added, and do not call request_edit. If it really is only a change to existing screens, call request_edit as before."

/** Sent when a plan gives people roles in an app nobody can sign in to. */
export const ROLES_NEED_SIGN_IN_NUDGE =
  "That plan has roles, but no screen where people sign in, so nobody could have one. Write your whole reply again with a sign-in screen in the plan (email and password, and creating an account). Do not mention this note."

/** Sent to the planner once it has asked about an API: the question is not asked twice, whatever the answer was. */
export const API_ASKED_NUDGE =
  "You already asked this person about an API, so do not ask it again. If they agreed to the APIs you suggested, or to some of them, plan the app around the real responses shown to you and list exactly those URLs in the plan's \"apis\". If they gave their own, use that. If they declined, asked for sample data, or did not answer the question, leave \"apis\" out, plan the app now with realistic sample data and say so in your assumptions."

/**
 * Phase 8 fast path: for a project that already has a built app, classify
 * the latest message before running the slow, streaming planner on it.
 * "edit" goes straight to the coder with focused context; "question",
 * "integration" and "unsupported" are answered directly, no ChangeSet. Every
 * other case (add_screen, structure, an unparseable router reply, or
 * nothing built yet) returns `{ handled: false }` so the caller falls back
 * to the planner exactly as it did before this existed.
 */
export async function routeMessage(run: LiveRun, projectId: string): Promise<{ handled: boolean }> {
  // Independent reads against a remote DB: fetch them together, and hand them on to the edit so it doesn't fetch them again.
  const [project, [lastUser], [, before], plan, chat] = await Promise.all([
    loadProject(projectId),
    db
      .select({ text: messages.text, pipelineData: messages.pipelineData })
      .from(messages)
      .where(and(eq(messages.projectId, projectId), eq(messages.sender, "user")))
      .orderBy(desc(messages.createdAt))
      .limit(1),
    // The message just before the latest one: a question an edit stopped on, if the person is answering it.
    db
      .select({ sender: messages.sender, text: messages.text, pipelineData: messages.pipelineData })
      .from(messages)
      .where(eq(messages.projectId, projectId))
      .orderBy(desc(messages.createdAt))
      .limit(2),
    latestPlan(projectId),
    loadRecentChat(projectId),
  ])
  const doc = readAppDoc(project.previewScreens)
  if (!doc.screens.some((s) => s.state === "ready")) return { handled: false }
  if (!lastUser?.text) return { handled: false }
  // A selected element makes "this"/"it" mean something specific: both the
  // router and the coder are told which one, and the edit targets its file.
  const element = parseElementRef((lastUser.pipelineData as { element?: unknown } | null)?.element)
  const message = element ? `${describeElement(element)}\n${lastUser.text}` : lastUser.text

  const manifest = ensureManifest(doc, plan)
  if (!manifest) return { handled: false }

  const pending = before?.sender === "assistant" ? pendingEditOf(before.pipelineData) : null
  const answer = pending?.approve ? plainAnswer(lastUser.text) : null
  if (pending && answer === "no") {
    const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text: "OK, I left it as it was. Nothing was changed." })
    run.emit({ type: "message_done", message: msg })
    await setPhase(projectId, "ready")
    run.emit({ type: "phase", phase: "ready" })
    return { handled: true }
  }
  if (pending && answer === "yes") {
    run.emit({ type: "run_state", state: "routed" })
    await runVerifiedEdit(run, projectId, { targets: pending.targets, instruction: pending.instruction }, { loaded: { project, plan }, chat, approved: pending.approve })
    return { handled: true }
  }

  // "Edit with AI" on a screen, or a selected element, already says it's a
  // change and where: skip the classification call and edit directly. One
  // that turns out to need a new screen still escalates to the planner.
  const screenId = (lastUser.pipelineData as { screenId?: unknown } | null)?.screenId
  const picked = element ? elementFile(element) : typeof screenId === "string" && screenId ? screenId : undefined
  if (picked) {
    run.emit({ type: "run_state", state: "routed" })
    // A follow-up on a screen ("more", "still the same") is usually about what the last edit changed, which may be a shared component.
    const targets = [...new Set([picked, ...chat.lastEditTargets])]
    const { needsPlan } = await runVerifiedEdit(run, projectId, { targets, instruction: message }, { loaded: { project, plan }, chat, escalate: true })
    return { handled: !needsPlan }
  }

  // An answer to the question an edit stopped on goes back to that edit, with the request and the question it lacks
  // on its own, instead of being classified as if it were a new request.
  if (pending) {
    run.emit({ type: "run_state", state: "routed" })
    const { needsPlan } = await runVerifiedEdit(
      run,
      projectId,
      { targets: pending.targets, instruction: resumedInstruction(pending, before!.text, message) },
      { loaded: { project, plan }, chat, escalate: true }
    )
    return { handled: !needsPlan }
  }

  run.emit({ type: "status", text: "Reading your message" })
  const { router } = getAgents()
  let toolCalls: Awaited<ReturnType<typeof runWithTools>>["toolCalls"]
  try {
    ;({ toolCalls } = await runWithTools(router, routerPrompt(manifest, message, activeThemeOf(doc.themes), doc.backend.provider === "local" ? "local" : "connected", chat.block)))
  } catch (e) {
    console.warn("router call failed, falling back to the planner", e instanceof Error ? e.message : e)
    return { handled: false }
  }
  const reply = toolCallsToRouterReply(toolCalls)
  if (!reply || reply.route === "add_screen" || reply.route === "structure") return { handled: false }

  if (reply.route === "theme") {
    if (!plan || !reply.theme) return { handled: false }
    run.emit({ type: "run_state", state: "routed" })
    run.emit({ type: "status", text: "Updating the theme" })
    return { handled: await runThemeEdit(run, projectId, project.userId, doc, plan, reply.theme) }
  }

  // The app's look is one file, so the request goes to the coder with that file as its target.
  if (reply.route === "design_system") {
    run.emit({ type: "run_state", state: "routed" })
    const { needsPlan } = await runVerifiedEdit(run, projectId, { targets: [STYLE_PATH], instruction: message }, { loaded: { project, plan }, chat, lookReview: true })
    return { handled: !needsPlan }
  }

  if (reply.route === "tab_bar") {
    if (!manifest.navigation.tabs.length || manifest.navigation.drawer) return { handled: false }
    run.emit({ type: "run_state", state: "routed" })
    const { needsPlan } = await runVerifiedEdit(run, projectId, { targets: [TAB_BAR_PATH], instruction: message }, { loaded: { project, plan }, chat, lookReview: true })
    return { handled: !needsPlan }
  }

  if (reply.route === "edit") {
    run.emit({ type: "run_state", state: "routed" })
    const changed = await addRequestedPackages(run, projectId, reply.packages)
    const { needsPlan } = await runVerifiedEdit(
      run,
      projectId,
      { targets: element ? [...new Set([elementFile(element), ...reply.targets])] : reply.targets.length ? reply.targets : chat.lastEditTargets, instruction: message },
      // The project loaded above predates the packages just added; saving the edit from it would drop them.
      { loaded: changed ? undefined : { project, plan }, chat }
    )
    return { handled: !needsPlan }
  }

  // question / integration / unsupported: answered directly, no ChangeSet, no new version.
  run.emit({ type: "run_state", state: "answered" })
  const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text: reply.answer || "Could you say a bit more about what you'd like changed?" })
  run.emit({ type: "message_done", message: msg })
  await setPhase(projectId, "ready")
  run.emit({ type: "phase", phase: "ready" })
  return { handled: true }
}
