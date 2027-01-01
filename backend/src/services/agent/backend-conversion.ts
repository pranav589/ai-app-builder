// Converts a project's data-access code between the states this builder's
// generated apps can be in: local (Zustand stores, or useState) and connected
// (React Query through a backend's AppClient; app-backend/clients.ts). This is
// the piece that makes "Connect Backend"/"Disconnect"
// a real rewrite instead of an instant file swap (with-backend.ts's legacy
// swap is for apps generated before this existed) -- styling and layout are
// frozen by the uiFreeze gate, so only how data is read and written changes.

import { backendFeatures } from "@app/shared/app-backend/providers"
import { emptyDataModel } from "@app/shared/app-runtime/data-model"
import { readAppDoc, type AppDoc, type BackendConfig } from "@app/shared/app-runtime/app-doc"
import { importsOf, isCodeFile } from "@app/shared/app-project/project"
import { isAppOwned } from "@app/shared/verify/ownership"
import { compileManifest } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"
import type { Workspace } from "@app/shared/verify/types"
import { withDependencies } from "@/lib/app-project/api-client"
import { platformVersions, swapDataLayer } from "@/lib/app-project/data-layer"
import { platformKitUpdates } from "@/lib/app-project/platform-kits"
import type { AppClient } from "@/lib/app-backend/app-client"
import { clientConfig } from "@/lib/app-backend/client-config"
import { appClientFor } from "@/lib/app-backend/clients"
import { conversionPrompt } from "@/lib/verify/conversion-prompts"
import { conversionCoderAdapter } from "@/lib/verify/conversion-coder"
import { uiFreezeGate } from "@/lib/verify/gates/ui-freeze"
import { runChange } from "@/lib/verify/run"
import { docFromWorkspace } from "@/lib/verify/workspace"
import { commitSnapshot } from "@/lib/versions/store"
import { updatePhones } from "../device/device.service"
import { loadProject } from "./history"
import type { LiveRun } from "./registry"
import { waiveRun } from "../usage/context"
import { traceTurn } from "../tracing/context"

const say = (run: LiveRun | null, text: string) => run?.emit({ type: "status", text })

/**
 * The files the model may need to rewrite. From local data: the stores, and app-owned files importing one or
 * "@/data/seed.json". From a backend: app-owned files importing its client. That is the hooks wrapping either, and
 * in an older app the screens that read one directly; screens that only use hooks are never targets.
 */
export function pickTargets(files: Record<string, string>, from: AppClient | null): string[] {
  const targets = new Set<string>()
  for (const [path, code] of Object.entries(files)) {
    if (!isCodeFile(path) || !code) continue
    if (path.startsWith("stores/")) {
      // Disconnecting is what creates stores, so there is nothing in one to convert.
      if (!from) targets.add(path)
      continue
    }
    if (!isAppOwned(path)) continue
    const matches = importsOf(code).some((s) => (from ? from.modules.includes(s) : s.startsWith("@/stores/") || s === "@/data/seed.json"))
    if (matches) targets.add(path)
  }
  return [...targets]
}

/**
 * Runs the conversion and commits it as one version. A failed conversion
 * (verification exhausted its repair budget) is never thrown: the backend
 * connection itself still goes through, just with its screens unconverted,
 * since leaving the app on working local data beats leaving it half-broken.
 * `previous` is the backend the stored code was written for; the doc already
 * names the one to convert to.
 */
export function convertBackend(run: LiveRun | null, projectId: string, previous: BackendConfig): Promise<{ converted: boolean; message?: string; doc?: AppDoc }> {
  return traceTurn(projectId, { name: "backend conversion" }, () => convert(run, projectId, previous))
}

async function convert(run: LiveRun | null, projectId: string, previous: BackendConfig): Promise<{ converted: boolean; message?: string; doc?: AppDoc }> {
  const project = await loadProject(projectId)
  const doc = readAppDoc(project.previewScreens)
  if (!doc.manifest) return { converted: false, message: "Your app isn't built yet: write here to go on with it, and its AI and accounts will be part of it." }

  let files: Record<string, string> = { ...(doc.files ?? {}) }
  for (const s of doc.screens) if (s.path && s.code !== undefined) files[s.path] = s.code

  const from = appClientFor(previous)
  const to = appClientFor(doc.backend)
  const direction = to ? "connect" : "disconnect"
  const data = doc.data ?? emptyDataModel()

  for (const path of from?.paths ?? []) delete files[path]
  if (to) {
    files = { ...files, ...to.files({ appSlug: projectId, config: await clientConfig(projectId, doc.backend) }) }
    if (files["package.json"]) files["package.json"] = withDependencies(files["package.json"], to.dependencies)
  }

  // The hooks and the layout below import platform modules an older app may not have yet.
  Object.assign(files, platformKitUpdates(files))

  // Recompiled BEFORE verification, not after: a converted screen's
  // useQuery/useMutation reads its QueryClient from context (no client
  // passed explicitly), so the render gate mounting it during the
  // conversion's own verification needs the connected root layout already
  // wrapping it in QueryClientProvider, the same as the real app will.
  for (const [path, code] of Object.entries(compileManifest(doc.manifest as AppManifest, { queryClientModule: to?.queryClientModule, features: backendFeatures(doc.backend), files }))) files[path] = code

  // Hooks still exactly as the data layer wrote them are swapped with no model call; only edited ones (an added
  // action) and an older app's screens are left for the model below.
  // Repairing a backend the code is already written for converts nothing but hooks still left on local stores.
  const sameClient = !!to && from?.queryClientModule === to.queryClientModule
  files = swapDataLayer(files, data, sameClient ? "local" : (from ?? "local"), to ?? "local", projectId)

  const targets = sameClient ? [] : pickTargets(files, from)
  let message: string | undefined
  if (targets.length) {
    say(run, direction === "connect" ? "Switching the app's screens to the connected backend" : "Switching the app's screens back to local storage")
    const ws: Workspace = { files, manifest: doc.manifest, queryClientModule: to?.queryClientModule, features: backendFeatures(doc.backend), packages: doc.packages }
    const targetFiles = targets.map((path) => ({ path, code: files[path] }))
    const platform = platformVersions(targets, data, to ?? "local", projectId)
    const prompt = conversionPrompt(to, targetFiles, data, Object.entries(platform).map(([path, code]) => ({ path, code })))

    const result = await runChange(ws, prompt, conversionCoderAdapter, { extraGates: [uiFreezeGate], projectKey: projectId })
    if (result.state === "needs_user") {
      waiveRun()
      console.warn(`[backend-conversion] ${projectId} (${direction}) didn't verify: ${result.message}`)
      message = `Some screens couldn't be converted automatically (${result.message}). You can ask to fix them from the chat.`
    } else {
      files = result.ws.files
    }
  }

  // doc.backend is read fresh above: the caller (provision.ts on connect,
  // disconnectBackend on disconnect) already points it at the new provider
  // before calling this, so docFromWorkspace's spread carries it through
  // unchanged -- this never sets it itself.
  const updatedDoc = docFromWorkspace(doc, { files, manifest: doc.manifest })
  const { doc: committedDoc } = await commitSnapshot(projectId, updatedDoc, { intent: direction === "connect" ? "Connected backend" : "Disconnected backend" })
  updatePhones(projectId)

  // The client builds its preview and code tab from the event stream, not a
  // fresh read of the commit, so without these it keeps the pre-conversion
  // code until the page is reloaded. committedDoc (not updatedDoc): the commit may prune files.
  // Files first: a screen that arrived before the files it imports would crash the preview.
  run?.emit({ type: "files", files: committedDoc.files ?? {} })
  for (const screen of committedDoc.screens) {
    if (screen.code !== undefined && screen.code !== (doc.screens.find((s) => s.id === screen.id)?.code)) run?.emit({ type: "screen_done", screen })
  }
  return { converted: true, message, doc: committedDoc }
}
