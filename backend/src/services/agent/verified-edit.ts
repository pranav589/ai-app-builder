
import { summarizeChange } from "@app/shared/agent/change-summary"
import { describeAccess, openedAccess } from "@app/shared/app-runtime/access"
import { emptyDataModel } from "@app/shared/app-runtime/data-model"
import { openedRoles } from "@app/shared/app-runtime/roles"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { projectExports } from "@app/shared/app-project/project"
import type { ChangeSet, Workspace } from "@app/shared/verify/types"
import type { AppManifest } from "@app/shared/manifest/schema"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { hasOwnTabBar, TAB_BAR_PATH } from "@app/shared/manifest/tab-bar"
import { isCompilerOwned } from "@app/shared/verify/ownership"
import { appClientFor } from "@/lib/app-backend/clients"
import { describeExistingDataLayer, missingAuthLayer, upgradedHooks } from "@/lib/app-project/data-layer"
import { coderAdapter } from "@/lib/verify/coder"
import { asksAboutLook, changeEvidence, describeStores, filesAskedFor, kitPartsBehind, liveDataHidden, mentionsTabBar, recordsHidden, sameLayout, selectFiles, writersBehind } from "@/lib/verify/context"
import { removedCode, reviewLosses } from "@/lib/verify/loss-review"
import { groundReply } from "@/lib/verify/reply-check"
import { reviewLook, screenshotScreens } from "@/lib/verify/visual-review"
import { screensToCheck } from "@/lib/verify/gates/render-host"
import { describeScreenLayout } from "@/lib/verify/gates/render"
import { verifiedEditPrompt } from "@/lib/verify/prompts"
import type { PendingEdit } from "@/lib/verify/router"
import { verifyChange } from "@/lib/verify/pipeline"
import { onDraft, runChange, type RunResult } from "@/lib/verify/run"
import { docFromWorkspace, workspaceFromDoc } from "@/lib/verify/workspace"
import { commitSnapshot } from "@/lib/versions/store"
import { routesOf } from "@/lib/verify/flows"
import { reportFlowRegressions } from "./flow-check"
import { latestPlan, loadProject, saveMessage, setPhase } from "./history"
import { loadRecentChat, type RecentChat } from "./recent-chat"
import type { EditRequest } from "./protocol"
import type { LiveRun } from "./registry"
import { emitAttempts, verifyDebugFail, withCurrentPlatform } from "./verify-glue"
import { apiSamplesFor, urlsIn } from "../api-probe/sample"
import { newSignInGate } from "@/lib/verify/gates/account-actions"
import { agreedApisGate } from "@/lib/verify/gates/agreed-apis"
import { isApiQuestion, testSuggestedApis } from "./api-gate"
import { logTiming } from "../timing"
import { markEdit, waiveRun, withUsageContext } from "../usage/context"
import { noteSpan, traceSpan } from "../tracing/context"

/**
 * The edit path: builds a Workspace from the AppDoc, runs the change
 * gateway (lib/verify/run.ts) with the coder model, and on success commits
 * a snapshot. On `needs_user`, posts a plain-words message and leaves the
 * app unchanged.
 *
 * With `escalate`, a change that turns out to need a new screen (the coder
 * says so, writes a new route file, or the edit targets a screen that
 * doesn't exist) returns { needsPlan: true } without saving anything, so the
 * caller can send it through the plan instead of dropping it.
 *
 * In a connected app, a change that lets more people see or change records is
 * not saved until the person agrees: it is kept on the question, and their yes
 * brings it back as `approved`. `unattended` is a repair nobody asked for, so
 * there is nobody to ask and such a change is dropped.
 */
export function runVerifiedEdit(
  run: LiveRun,
  projectId: string,
  edit: EditRequest,
  opts: { escalate?: boolean; strong?: boolean; lookReview?: boolean; flowCheck?: boolean; unattended?: boolean; approved?: ChangeSet; chat?: RecentChat; loaded?: { project: Awaited<ReturnType<typeof loadProject>>; plan: Awaited<ReturnType<typeof latestPlan>> } } = {}
): Promise<{ needsPlan: boolean }> {
  return traceSpan("step", "change app", (span) => {
    span.set({ input: edit })
    return changeApp(run, projectId, edit, opts)
  })
}

async function changeApp(run: LiveRun, projectId: string, edit: EditRequest, opts: NonNullable<Parameters<typeof runVerifiedEdit>[3]>): Promise<{ needsPlan: boolean }> {
  const t0 = Date.now()
  markEdit()
  // The router already read these in this run; nothing writes them in between.
  const [project, plan] = opts.loaded ? [opts.loaded.project, opts.loaded.plan] : await Promise.all([loadProject(projectId), latestPlan(projectId)])
  const chat = opts.chat ?? (await loadRecentChat(projectId))
  const doc = readAppDoc(project.previewScreens)
  const ready = doc.screens.filter((s) => s.state === "ready" && s.code && s.path)
  const manifest = ensureManifest(doc, plan)
  if (!manifest) return { needsPlan: true }
  const current = withCurrentPlatform(workspaceFromDoc({ ...doc, manifest }))
  const mode = appClientFor(doc.backend) ?? "local"
  const data = doc.data ?? emptyDataModel()
  // Without a backend everything is on the one phone, and the rules do nothing yet.
  const connected = mode !== "local"
  const ws = { ...current, files: { ...missingAuthLayer(current.files, data, mode, projectId), ...current.files, ...upgradedHooks(current.files, data, mode, projectId) } }

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "")
  const targetPaths = new Set<string>()
  let unknownScreen = false
  for (const t of edit.targets) {
    // The last edit's changed files are targets of a follow-up, and a tab bar or manifest change lists generated ones.
    if (isCompilerOwned(t)) continue
    const screen = ready.find((s) => s.id === t || norm(s.name) === norm(t) || s.path === t)
    if (screen) targetPaths.add(screen.path!)
    // Not there until the app gets its own bar: the edit writes it.
    else if (t === TAB_BAR_PATH) targetPaths.add(t)
    else if (ws.files[t.replace(/^@\//, "")]) targetPaths.add(t.replace(/^@\//, ""))
    else if (!t.includes("/") || /^app\//.test(t)) unknownScreen = true
  }
  if (opts.escalate && unknownScreen) return { needsPlan: true }
  if (!targetPaths.size && ready.length > 1) {
    // Guessing a screen would change the wrong one; a vague request about "the page" gets a question instead.
    const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text: `Which screen do you mean? ${ready.map((s) => s.name).join(", ")}` })
    run.emit({ type: "message_done", message: msg })
    await setPhase(projectId, "ready")
    run.emit({ type: "phase", phase: "ready" })
    return { needsPlan: false }
  }
  if (!targetPaths.size && ready[0]) targetPaths.add(ready[0].path!)
  const nameOf = (path: string) => path === TAB_BAR_PATH ? "the tab bar" : ready.find((s) => s.path === path)?.name ?? path.split("/").pop()!.replace(/\.\w+$/, "")
  const label = [...targetPaths].map(nameOf).join(", ")

  run.emit({ type: "status", text: `Editing ${label}`, since: Date.now() })
  // What the first target screen looks like now; the coder can't see rendering, and a vague request is matched against it.
  const layoutPath = [...targetPaths].find((p) => p.startsWith("app/"))
  const tLayout = Date.now()
  const layout = layoutPath ? await describeScreenLayout(ws, layoutPath) : ""
  logTiming(projectId, "edit-layout", Date.now() - tLayout, `lines=${layout ? layout.split("\n").length : 0}`)
  const apiSamples = await apiSamplesFor(edit.instruction)
  const buildPrompt = (w: typeof ws, screenLayout: string) => {
    const files = selectFiles(w, [...targetPaths])
    return verifiedEditPrompt(edit.instruction, files, {
      writers: writersBehind(w, files),
      manifest,
      components: Object.entries(projectExports(ws.files)).map(([n, e]) => `${n} (${e.module})`).join(", "),
      data: doc.data ?? emptyDataModel(),
      access: connected ? describeAccess(data.collections) : "",
      hooks: describeExistingDataLayer(ws.files, doc.data ?? emptyDataModel()),
      stores: describeStores(ws.files),
      designDoc: project.designDoc,
      history: chat.block,
      apiSamples,
      layout: screenLayout,
      kitParts: kitPartsBehind(screenLayout, w),
      packages: doc.packages,
      tabBar: targetPaths.has(TAB_BAR_PATH) || mentionsTabBar(edit.instruction) ? (hasOwnTabBar(manifest, w.files) ? "own" : "native") : undefined,
    })
  }
  const prompt = buildPrompt(ws, layout)

  logTiming(projectId, "edit-context", Date.now() - t0, `targets=${label} prompt_chars=${prompt.length}`)
  const tChange = Date.now()
  // Read from the whole request: a resumed one holds the question that named the API and the person's answer.
  const apis = agreedApisGate([...(plan?.apis ?? []), ...urlsIn(edit.instruction)])
  const attempt = (w: typeof ws, p: string, why = "write the change") =>
    traceSpan("step", why, () => runChange(w, p, coderAdapter, {
      strong: opts.strong,
      extraGates: [apis, newSignInGate(ws)],
      debugFail: verifyDebugFail(),
      projectKey: projectId,
      onState: (state) => {
        run.emit({ type: "run_state", state })
        run.emit({ type: "status", text: state === "repairing" ? `Fixing ${label}` : `Editing ${label}`, since: Date.now() })
      },
    }))
  // What they agreed to is saved as it was; only if the app has moved on since is it worked out again.
  const agreed = opts.approved ? await verifyChange(ws, opts.approved, projectId) : null
  let result: RunResult =
    agreed?.ok && agreed.ws
      ? { state: "committed", ws: agreed.ws, changed: agreed.changed, intent: opts.approved!.intent, declined: false, attempts: [], changeSet: opts.approved! }
      : await attempt(ws, prompt)
  emitAttempts(run, result.attempts)
  /** Access rules and other data settings live in the manifest, so a change to them alone touches no file. */
  const changedData = (r: RunResult) => r.state === "committed" && docFromWorkspace(doc, r.ws).data !== doc.data
  const changedNothing = (r: RunResult) => r.state === "committed" && !r.changed.length && !changedData(r)

  // The router can miss the screen at fault. The model then asks for its file, which the person has no way to give.
  const unchangedReply = result.state === "needs_user" ? (result.reason === "question" ? result.message : "") : changedNothing(result) ? result.intent : ""
  const shown = selectFiles(ws, [...targetPaths])
  const asked = filesAskedFor(ws, [...shown, ...writersBehind(ws, shown)], unchangedReply)
  if (asked.length) {
    for (const path of asked) targetPaths.add(path)
    result = await withUsageContext({ repair: true }, () => attempt(ws, buildPrompt(ws, layout), "again with the files it asked for"))
    emitAttempts(run, result.attempts)
  }

  // Check: a change that leaves the screen looking exactly as before is usually a miss (the wrong item, or edits that
  // don't reach what was asked about), so the model sees that and gets one more go. Retries are not billed to the person.
  let looksSame = false
  // What they agreed to is final: another run could go further than their yes.
  const settled = !!agreed?.ok
  const layoutTells = !!layout && !!layoutPath && !recordsHidden(ws, layoutPath, layout)
  // A change that touched nothing but explained why (the request can't be done) is the answer, not a miss.
  if (result.state === "committed" && !settled && layoutPath && layout && !result.declined) {
    // Every screen the change touched, not only the first one named: units chosen in Settings show on the other screens.
    const sameAsBefore = async (r: Committed) => {
      // The outline is of the screen only, never the tab bar over it.
      if (r.changed.includes(TAB_BAR_PATH)) return false
      if (!layoutTells || liveDataHidden(ws, r.ws, r.changed, layoutPath) || !sameLayout(await describeScreenLayout(r.ws, layoutPath), layout)) return false
      for (const path of r.changed.filter((p) => p !== layoutPath && ready.some((s) => s.path === p)))
        if (!sameLayout(await describeScreenLayout(r.ws, path), await describeScreenLayout(ws, path))) return false
      return true
    }
    looksSame = await sameAsBefore(result)
    // An edit that isn't about looks ("save it when I tap") legitimately leaves the layout alone, so only a no-op is retried then.
    if ((looksSame && result.changed.length && asksAboutLook(edit.instruction)) || changedNothing(result)) {
      const note = `\n\nYour previous attempt left the screen looking exactly as before${result.changed.length ? "" : " (it changed nothing)"}. Look at the layout again: find the item the request means, and change what actually produces it. If the request was not about how the screen looks, make the change it does ask for. In report_change, describe the whole change the person asked for, not this correction.`
      const retry = await withUsageContext({ repair: true }, () => attempt(result.state === "committed" ? result.ws : ws, buildPrompt(result.state === "committed" ? result.ws : ws, layout) + note, "again: nothing looked different"))
      emitAttempts(run, retry.attempts)
      if (retry.state === "committed") {
        result = onTop(ws, result, retry)
        looksSame = await sameAsBefore(result)
      }
    }
  }
  // A change that restyles the whole app is judged by how the screens look: the gates only know the code is valid. One fix round at most.
  if (opts.lookReview && result.state === "committed" && result.changed.length && !result.declined) {
    run.emit({ type: "status", text: "Checking how it looks", since: Date.now() })
    const styled = result.ws
    const shots = await screenshotScreens(styled, screensToCheck(styled, result.changed), tabBarLook(styled))
    const problem = await withUsageContext({ repair: true }, () => reviewLook(edit.instruction, shots))
    if (problem) {
      const note = `\n\nYour previous attempt is in the files above. Looking at the screens after it: ${problem}\nFix that and keep everything the request asked for. In report_change, describe the whole change the person asked for, not this correction.`
      const retry = await withUsageContext({ repair: true }, () => attempt(styled, buildPrompt(styled, layout) + note, "fix what the look review found"))
      emitAttempts(run, retry.attempts)
      if (retry.state === "committed" && retry.changed.length) result = onTop(ws, result, retry)
    }
  }
  // A fix can take away something nobody asked to lose, which no gate sees. It gets one go at putting that back; what is
  // still missing after it is said in the reply. A change they agreed to was reviewed before they were asked.
  let lost: string | null = null
  if (result.state === "committed" && result.changed.length && !settled) {
    const review = (w: typeof ws) => withUsageContext({ repair: true }, () => reviewLosses(edit.instruction, removedCode(ws, w)))
    const tReview = Date.now()
    lost = await review(result.ws)
    logTiming(projectId, "edit-loss-review", Date.now() - tReview, lost ? `lost: ${lost}` : "ok")
    if (lost) {
      run.emit({ type: "status", text: "Putting back something the change removed", since: Date.now() })
      const note = `\n\nYour previous attempt is in the files above, and it took away something the request did not ask to lose: ${lost}\nPut back only that, in a way that fits the new version, and keep everything else the attempt did: do not go back to the old screen. This is what the attempt changed ("-" lines are how it was before):\n${removedCode(ws, result.ws)}\nIn report_change, describe the whole change the person asked for, not this correction.`
      const draft = result
      const retry = await withUsageContext({ repair: true }, () => attempt(draft.ws, buildPrompt(draft.ws, layout) + note, "put back what was lost"))
      emitAttempts(run, retry.attempts)
      if (retry.state === "committed" && retry.changed.length) {
        const fixed = onTop(ws, draft, retry)
        // Putting everything back is not a fix: the change they asked for stands, and the reply says what it cost.
        if (!changedNothing(fixed)) {
          result = fixed
          lost = await review(result.ws)
        }
      }
    }
  }
  // An API it asks to use is tested before the person is asked to agree to it.
  if (result.state === "needs_user" && result.reason === "question" && isApiQuestion(result.message)) {
    const question = result
    const askAgain = async (note: string) => {
      const again = await withUsageContext({ repair: true }, () => attempt(ws, `${prompt}\n\nYou asked:\n${question.message}\n\n${note} Call ask_question with it.`, "suggest an API that works"))
      return again.state === "needs_user" && again.reason === "question" ? again.message : ""
    }
    result = { ...question, message: (await testSuggestedApis(question.message, askAgain, edit.instruction)).text }
  }
  logTiming(projectId, "edit-change", Date.now() - tChange, `attempts=${result.attempts.length} state=${result.state}`)

  // A change that never passed the checks, or changed nothing, is free. A question back to the person is a reply.
  if (result.state === "needs_user" ? result.reason === "exhausted" : changedNothing(result)) waiveRun()

  if (result.state === "needs_user") {
    // The person's reply is an answer to this, not a new request: the router resumes the edit from it.
    const pendingEdit: PendingEdit = { instruction: edit.instruction, targets: [...targetPaths] }
    const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text: result.message, meta: { pendingEdit } })
    run.emit({ type: "message_done", message: msg })
    await setPhase(projectId, "ready")
    run.emit({ type: "phase", phase: "ready" })
    return { needsPlan: false }
  }

  if (changedNothing(result)) {
    // Never report a no-op as done: nothing was committed. Only a model that said outright it can't do this is quoted; one that claimed success without changing a file is not believed.
    const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text: (result.declined && result.intent) || "I couldn't work out how to make that change, so nothing is different. Could you tell me which part of the screen you mean, or what it should look like?" })
    run.emit({ type: "message_done", message: msg })
    await setPhase(projectId, "ready")
    run.emit({ type: "phase", phase: "ready" })
    return { needsPlan: false }
  }

  const updatedDoc = docFromWorkspace(doc, result.ws)
  const opened = connected && !settled ? [...openedAccess(data.collections, updatedDoc.data?.collections ?? []), ...openedRoles(data, updatedDoc.data ?? emptyDataModel())] : []
  if (opened.length) {
    if (opts.unattended) {
      console.warn(`[edit ${projectId}] dropped a repair that opens access: ${opened.join(" ")}`)
      return { needsPlan: false }
    }
    const pendingEdit: PendingEdit = { instruction: edit.instruction, targets: [...targetPaths], approve: { ...result.changeSet, intent: result.intent } }
    const text = `I found a way to do this, but it changes who can use your app's data, so I need your OK first:\n\n${opened.map((o) => `- ${o}`).join("\n")}\n\n${lost ? `It would also take something away: ${lost}\n\n` : ""}Nothing has changed yet. Reply "yes" to go ahead, or tell me what you'd like instead.`
    const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text, meta: { pendingEdit } })
    run.emit({ type: "message_done", message: msg })
    await setPhase(projectId, "ready")
    run.emit({ type: "phase", phase: "ready" })
    return { needsPlan: false }
  }
  // Not only the files the change wrote: verifying it also restores a platform module it now imports (@/notifications,
  // dropped while unused), and a preview without it crashes and sets off a repair that takes the import back out.
  const changedFiles = !sameFiles(updatedDoc.files ?? {}, doc.files ?? {})
  // The change is already verified: show it now rather than after the (remote, multi-statement) commit. Its other
  // files go first: a screen that arrived before a helper it imports would crash the preview and set off a needless repair.
  if (changedFiles) run.emit({ type: "files", files: updatedDoc.files ?? {} })
  for (const path of result.changed) {
    const screen = updatedDoc.screens.find((s) => s.path === path)
    if (screen) run.emit({ type: "screen_done", screen })
  }
  const tCommit = Date.now()
  const { version, doc: committedDoc } = await commitSnapshot(projectId, updatedDoc, {
    author: project.userId,
    intent: result.intent || `Edit: ${edit.instruction.slice(0, 140)}`,
    runId: run.runId,
  })
  logTiming(projectId, "commit-snapshot", Date.now() - tCommit)
  // commitSnapshot may have pruned package.json/app.json, and the client's code tab is built from this stream, not a fresh read of the commit.
  if (changedFiles && !sameFiles(committedDoc.files ?? {}, updatedDoc.files ?? {})) run.emit({ type: "files", files: committedDoc.files ?? {} })

  // The model's own one-sentence <intent> often carries something worth
  // telling the user (e.g. it built the closest version of an unsupported
  // request and said what's missing); a generic "Updated X." would bury that
  // in the Versions panel instead of surfacing it where the user is looking.
  // No target named means the router couldn't tell which screen it meant, so there is nothing to compare against.
  const change = summarizeChange({ changed: result.changed, screens: ready.map((s) => ({ name: s.name, path: s.path })), targeted: edit.targets.length ? [...targetPaths] : [], version })
  // What the edit was and which files it changed, so a follow-up ("still the same", "more") finds the same place (recent-chat.ts).
  const meta = { change, edit: { instruction: edit.instruction.slice(0, 600), targets: result.changed.length ? result.changed : [...targetPaths] } }
  // The reply is the coder's own account of its change; a second look drops any claim the change doesn't back up.
  // A visible change is its own evidence; the second look is for replies about changes the layout can't confirm.
  const unconfirmed = looksSame || !layoutTells
  const layoutAfter = unconfirmed && layoutPath && result.intent ? await describeScreenLayout(result.ws, layoutPath) : ""
  noteSpan({ output: { changed: result.changed, version, lost, looksSame, reply: result.intent } })
  const reply = result.intent && unconfirmed ? await withUsageContext({ repair: true }, () => groundReply(edit.instruction, result.intent, changeEvidence(ws, result.ws, result.changed, layout, layoutAfter, { before: describeAccess(data.collections), after: describeAccess(updatedDoc.data?.collections ?? []) }))) : result.intent
  const [msg] = await Promise.all([saveMessage(projectId, { sender: "assistant", kind: "standard", text: (reply || `Updated ${label}.`) + (looksSame && result.changed.length && asksAboutLook(edit.instruction) ? " I can't see any difference on the screen from this, so please check that it looks the way you wanted." : "") + (lost ? `\n\nThis change also took something away: ${lost} Tell me if you want it back.` : ""), version, meta }), setPhase(projectId, "ready")])
  run.emit({ type: "message_done", message: msg })
  run.emit({ type: "phase", phase: "ready" })
  // After the reply, so the person isn't kept waiting on a check that almost always finds nothing.
  if (opts.flowCheck !== false && result.changed.some((p) => p.startsWith("app/") || p.startsWith("components/") || p.startsWith("hooks/")))
    await traceSpan("step", "flows after the edit", () => reportFlowRegressions(run, projectId, plan?.flows, { ws, routes: routesOf(doc.screens) }, { ws: result.ws, routes: routesOf(updatedDoc.screens) })).catch((e) =>
      console.warn(`[edit ${projectId}] flow check failed`, e instanceof Error ? e.message : e)
    )
  return { needsPlan: false }
}

type Committed = Extract<RunResult, { state: "committed" }>

/** A retry that started from an earlier result, as one result measured from the app as it was before both. */
function onTop(before: Workspace, first: Committed, next: Committed): Committed {
  const changed = [...new Set([...first.changed, ...next.changed])].filter((p) => next.ws.files[p] !== before.files[p])
  return { ...next, changed, changeSet: joined(first.changeSet, next) }
}

/** A later run's change on top of an earlier one it started from, as one change. */
function joined(first: ChangeSet, next: Committed): ChangeSet {
  const files = onDraft({ cs: first, ws: next.ws }, { ...next.changeSet, files: [] }).files
  const later = next.changeSet.files.filter((f) => !files.some((x) => x.path === f.path))
  const written = later.map((f) => (next.ws.files[f.path] === undefined ? { path: f.path, op: "delete" as const } : { path: f.path, op: "write" as const, content: next.ws.files[f.path] }))
  return { intent: next.intent, manifestPatch: [...first.manifestPatch, ...next.changeSet.manifestPatch], files: [...files, ...written] }
}

/** How to photograph an app with its own tab bar: with the icon font, which most of the bar is, on a phone that shows the bar. */
function tabBarLook(ws: Workspace) {
  const manifest = ws.manifest as AppManifest
  if (!hasOwnTabBar(manifest, ws.files)) return {}
  return { fonts: true, ...(manifest.navigation.tabBarOn === "android" ? { device: "android-small" } : {}) }
}

function sameFiles(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
}
