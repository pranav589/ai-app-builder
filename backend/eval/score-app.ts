// Free, deterministic checks on a generated app (no model calls), shared by a live run and by --replay of a saved
// one, so gate or scoring changes never cost credits.

import type { AppPlan } from "@app/shared/agent/types"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { isOpenAccess, resolveAccess } from "@app/shared/app-runtime/access"
import { isGatewayError } from "@/lib/verify/retry"
import type { AppExpectations } from "./apps"

export type AppScore = {
  screensPlanned: number
  screensReady: number
  /** Screens lost to a gateway outage, not to the generator: reported, but not counted as the app's fault. */
  gatewayLost: string[]
  /** Failed expectations, as readable sentences; empty when the app met them all. */
  misses: string[]
}

export function scoreApp(plan: AppPlan | null, doc: AppDoc, expects: AppExpectations): AppScore {
  const screensPlanned = plan?.screens.length ?? 0
  const screensReady = doc.screens.filter((s) => s.state === "ready").length
  const gatewayLost = doc.screens.filter((s) => s.state !== "ready" && s.error && isGatewayError(new Error(s.error))).map((s) => s.id)
  const collections = doc.data?.collections ?? []
  const misses: string[] = []

  if (!plan) misses.push("no plan was produced")
  if (screensPlanned < expects.minScreens) misses.push(`planned ${screensPlanned} screens, expected at least ${expects.minScreens}`)
  const unbuilt = screensPlanned - screensReady - gatewayLost.length
  if (unbuilt > 0) misses.push(`${unbuilt} of ${screensPlanned} planned screens did not build`)
  if (collections.length < expects.minCollections) misses.push(`${collections.length} collections, expected at least ${expects.minCollections}`)
  if (expects.relations && !collections.some((c) => c.fields.some((f) => f.type === "relation"))) misses.push("no relation field between collections")
  if (expects.sharedData) {
    const shared = collections.some((c) => {
      const a = resolveAccess(c.access)
      return a.read === "public" && !isOpenAccess(a) && a.update === "owner"
    })
    if (!shared) misses.push("no collection shared between users (publicly readable, owner-editable)")
  }
  return { screensPlanned, screensReady, gatewayLost, misses }
}
