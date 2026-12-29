// Free, deterministic checks on a generated app (no model calls), shared by a live run and by --replay of a saved
// one, so gate or scoring changes never cost credits.

import type { AgentEvent, AppPlan } from "@app/shared/agent/types"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { isMemberRule, isOpenAccess, resolveAccess } from "@app/shared/app-runtime/access"
import { layoutViolations } from "@/lib/verify/gates/layout"
import { literalColors, stripComments } from "@/lib/verify/gates/policy"
import { isGatewayError } from "@/lib/verify/retry"
import type { FlowResult } from "@/lib/verify/flows"
import type { AppExpectations } from "./apps"
import type { FeatureResult } from "./feature-tester"

export type AppScore = {
  screensPlanned: number
  screensReady: number
  /** Screens lost to a gateway outage, not to the generator: reported, but not counted as the app's fault. */
  gatewayLost: string[]
  /** Failed expectations, as readable sentences; empty when the app met them all. */
  misses: string[]
  design: DesignScore
  /** The plan's user flows played on the finished app; absent when the plan has none or no browser could play them. */
  flows?: { passed: number; total: number }
  /** What the prompt asked for, tried by the feature tester; absent when nothing could try it. */
  features?: { passed: number; total: number }
}

type AttemptEvent = Extract<AgentEvent, { type: "attempt" }>

/** The attempts made while the screens were being built: the ones after "ready" repair user flows, and counting them put first tries above 100%. */
export function buildAttempts(events: AgentEvent[]): AttemptEvent[] {
  const ready = events.findIndex((e) => e.type === "phase" && e.phase === "ready")
  return (ready < 0 ? events : events.slice(0, ready)).filter((e) => e.type === "attempt")
}

/** How premium the built screens are, from their code alone. Reported, not an expectation: it tracks design changes over time. */
export type DesignScore = {
  /** Ready screens built from "@/kit". */
  kitScreens: number
  /** Ready screens using the image-led pieces (Hero, MediaCard, StickyCTA). */
  imageLedScreens: number
  /** Color literals across ready screens that don't come from the theme. */
  hardcodedColors: number
  /** The plan carries a signature motif and a font pairing. */
  artDirected: boolean
  /** Ready screens whose list of records is a ListScreen (one scrolling body under a fixed header). */
  listScreens: number
  /** Layout gate violations across ready screens (nested lists, hand-placed bottom bars, a root that isn't Screen...). Also a miss. */
  layoutViolations: string[]
  /** The responsive-layout subset of layoutViolations (fixed widths, literal insets and font sizes...), counted per rule: the before/after number for kit and prompt changes. */
  responsiveViolations: Record<string, number>
}

const MEDIA_USE = /\b(?:Hero|MediaCard|StickyCTA)\b/

const RESPONSIVE_CODES = new Set(["layout_fixed_width", "layout_dimensions", "layout_inset_literal", "layout_font_literal", "layout_scrim_top"])

function scoreDesign(plan: AppPlan | null, doc: AppDoc): DesignScore {
  const violations = doc.screens.filter((s) => s.state === "ready" && s.code).flatMap((s) => layoutViolations(`app/${s.id}.tsx`, s.code!).map((v) => ({ screen: s.id, code: v.code })))
  const codes = doc.screens.filter((s) => s.state === "ready" && s.code).map((s) => stripComments(s.code!))
  return {
    kitScreens: codes.filter((c) => /from\s+["']@\/kit["']/.test(c)).length,
    imageLedScreens: codes.filter((c) => MEDIA_USE.test(c)).length,
    hardcodedColors: codes.reduce((n, c) => n + literalColors(c).length, 0),
    artDirected: Boolean(plan?.design.signature && plan.design.fontPairing),
    listScreens: codes.filter((c) => /<ListScreen\b/.test(c)).length,
    layoutViolations: violations.map((v) => `${v.screen}: ${v.code}`),
    responsiveViolations: violations.filter((v) => RESPONSIVE_CODES.has(v.code)).reduce<Record<string, number>>((n, v) => ({ ...n, [v.code]: (n[v.code] ?? 0) + 1 }), {}),
  }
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
  if (expects.selfRelation && !collections.some((c) => c.fields.some((f) => f.type === "relation" && f.to === c.name)))
    misses.push("no relation from a collection to its own kind (replies to a comment)")
  if (expects.sharedData) {
    const shared = collections.some((c) => {
      const a = resolveAccess(c.access)
      return a.read === "public" && !isOpenAccess(a) && a.update === "owner"
    })
    if (!shared) misses.push("no collection shared between users (publicly readable, owner-editable)")
  }
  if (expects.membersOnly && !collections.some((c) => isMemberRule(resolveAccess(c.access).read)))
    misses.push("no members-only collection (read limited to a group's members)")
  if (expects.tabStack && !Object.values(doc.manifest?.screens ?? {}).some((s) => s.within))
    misses.push("no screen opens inside its tab (manifest \"within\")")
  const design = scoreDesign(plan, doc)
  if (design.layoutViolations.length) misses.push(`layout: ${design.layoutViolations.join(", ")}`)
  return { screensPlanned, screensReady, gatewayLost, misses, design }
}

/** Folds played user flows into a score: a flow that fails is a feature that doesn't work, so it is a miss. */
export function withFlows(score: AppScore, results: FlowResult[] | null): AppScore {
  if (!results?.length) return score
  const failed = results.filter((r) => !r.ok)
  return {
    ...score,
    flows: { passed: results.length - failed.length, total: results.length },
    misses: [...score.misses, ...failed.map((r) => `flow "${r.flow}" fails: ${r.problem ?? "no reason given"}`)],
  }
}

/** Folds in what the feature tester found. A feature of the prompt that doesn't work is a miss, whatever the plan's own flows say. */
export function withFeatures(score: AppScore, results: FeatureResult[] | null): AppScore {
  if (!results?.length) return score
  const failed = results.filter((r) => !r.ok)
  return {
    ...score,
    features: { passed: results.length - failed.length, total: results.length },
    misses: [...score.misses, ...failed.map((r) => `feature "${r.feature}" doesn't work: ${r.reason}`)],
  }
}
