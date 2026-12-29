// Installs the npm packages a plan or an edit asked for, before the app is built or changed, and records them on the
// app document (AppDoc.packages) so every later rebuild keeps them. A package that can't be added is explained in the
// chat and the work goes on without it: the build's import check then tells the model to use something else.

import type { AddedPackage } from "@/lib/packages/location"
import { addPackage, isBuiltIn } from "@/lib/packages/packages.service"
import { parsePackageRequest } from "@/lib/packages/spec"
import { queueNativePackage } from "@/lib/native-releases/requests"
import { commitSnapshot } from "@/lib/versions/store"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { id, loadProject, saveMessage } from "./history"
import type { LiveRun } from "./registry"
import { traceSpan } from "../tracing/context"

const list = (names: string[]) => names.join(", ")

// Names already tried in a run: the message check and the router often both list one, and a failure shouldn't be reported twice.
const tried = new WeakMap<LiveRun, Set<string>>()

function reportText(added: AddedPackage[], failed: string[]): string {
  const store = added.filter((a) => a.runtime === "store").map((a) => a.name)
  const goes = added.filter((a) => a.runtime === "expo-go").map((a) => `${a.name}@${a.version}`)
  const tendril = added.filter((a) => a.runtime === "tendril").map((a) => a.name)
  const lines = [
    ...failed,
    ...(goes.length ? [`${list(goes)} runs on your phone in Expo Go, which has that exact version. Its web preview is a placeholder unless the package has a web build.`] : []),
    ...(tendril.length ? [`${list(tendril)} runs on your phone in the Tendril app (it asks you to update first if yours is older). Its web preview is a placeholder.`] : []),
    ...(store.length ? [`${list(store)} needs native code, so it only works in a store build. The previews run the app without it.`] : []),
  ]
  return lines.join("\n")
}

const install = (request: string) =>
  traceSpan("step", `install ${request}`, async (span) => {
    const result = await addPackage(request)
    span.set({ output: result, ...("error" in result && { status: "error", error: result.error }) })
    return result
  })

/** True when the app document changed, so a caller holding it loaded must read it again. */
export async function addRequestedPackages(run: LiveRun, projectId: string, requested: string[] | undefined): Promise<boolean> {
  return traceSpan("step", "add packages", async () => {
    // A bare name the app already has is skipped: the message check and the router often both list the same package.
    const has = readAppDoc((await loadProject(projectId)).previewScreens).packages ?? {}
    const seen = tried.get(run) ?? new Set<string>()
    tried.set(run, seen)
    // A built-in one (expo-notifications for "remind me") needs nothing: saying so would only puzzle the person.
    const builtIn = (r: string) => {
      const parsed = parsePackageRequest(r)
      return !("error" in parsed) && isBuiltIn(parsed.name)
    }
    const wanted = [...new Set(requested ?? [])].filter((r) => !(r in has) && !seen.has(r) && !builtIn(r))
    for (const r of wanted) seen.add(r)
    if (!wanted.length) return false
    run.emit({ type: "status", text: `Adding ${list(wanted)}` })
    const added: AddedPackage[] = []
    const failed: string[] = []
    for (const request of wanted) {
      const result = await install(request)
      if ("error" in result) {
        failed.push(result.error)
        continue
      }
      added.push(result.added)
      // What its bundle leaves to the app (react-native-svg under a QR code library) goes in the app too.
      for (const need of result.added.requires ?? []) {
        if (has[need]) continue
        const dependency = await install(need)
        if ("added" in dependency) added.push(dependency.added)
        else failed.push(dependency.error)
      }
    }
    // A native package no Tendril app has yet is queued, so a later Tendril app can carry it.
    await Promise.all(added.filter((a) => a.runtime === "store").map((a) => queueNativePackage(a.name, a.version)))
    if (added.length) {
      const project = await loadProject(projectId)
      const doc = readAppDoc(project.previewScreens)
      const packages = { ...doc.packages, ...Object.fromEntries(added.map((a) => [a.name, a.version])) }
      await commitSnapshot(projectId, { ...doc, packages }, { author: project.userId, intent: `Added ${list(added.map((a) => a.name))}` })
    }
    const text = reportText(added, failed)
    if (!text) return added.length > 0
    const messageId = id("msg")
    run.emit({ type: "message_start", id: messageId })
    run.emit({ type: "message_done", message: await saveMessage(projectId, { id: messageId, sender: "assistant", kind: "standard", text }) })
    return added.length > 0
  }, { requested: requested ?? [] })
}
