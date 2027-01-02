// Builds a manifest for a project that doesn't have one yet: a project
// built before the manifest existed, opening for the first time since.
// Best-effort: the result just needs to be valid and behave like the app
// already does: a wrong guess (e.g. which screens take an id param) is
// fixed by the next edit's manifest_patch, not by this migration being
// perfect.

import { ICONS } from "@app/shared/app-project/icons"
import { ALLOWED_PACKAGES } from "@app/shared/app-project/project"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppPlan, PlanScreen } from "@app/shared/agent/types"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { APP_PAYMENT_PROVIDER, PAYMENT_PROVIDERS } from "@app/shared/payments/providers"
import { withHome } from "./compile"
import { withFittedNotify } from "./push"
import { matchCollection, screenApiItem, screenRecord } from "./screen-record"
import { applyPatch } from "./schema"
import type { JsonPatchOp } from "@app/shared/verify/types"
import type { AppManifest } from "./schema"

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "app"

/** The planner's icon when it is in the vocabulary; otherwise a fuzzy match on the screen's name, for plans made before the planner chose icons. */
function guessIcon(s: Pick<PlanScreen, "id" | "name" | "icon">): string {
  const planned = ICONS.find((i) => i.ion === s.icon)
  if (planned) return planned.ion
  const words = `${s.id} ${s.name}`.toLowerCase()
  const found = ICONS.find((i) => words.includes(i.md.split("_")[0]) || words.includes(i.sf.split(".")[0]))
  return (found ?? ICONS[0]).ion
}

/** The manifest's collections, made from the data model with every tap target fitted to the screens. */
function collectionsFrom(data: DataModel, screens: AppManifest["screens"]): AppManifest["collections"] {
  const collections: AppManifest["collections"] = {}
  for (const c of withFittedNotify(data, screens).collections) {
    const fields: AppManifest["collections"][string]["fields"] = {}
    for (const f of c.fields) fields[f.name] = { type: f.type, label: f.label, options: f.options, ...(f.to ? { to: f.to } : {}), ...(f.onDelete ? { onDelete: f.onDelete } : {}) }
    collections[c.name] = {
      label: c.label,
      fields,
      seed: c.seed,
      ...(c.access ? { access: c.access } : {}),
      ...(c.unique ? { unique: c.unique } : {}),
      ...(c.derived ? { derived: c.derived } : {}),
      ...(c.reminder ? { reminder: c.reminder } : {}),
      ...(c.notify ? { notify: c.notify } : {}),
      ...(c.schedule ? { schedule: c.schedule } : {}),
      ...(c.payment ? { payment: c.payment } : {}),
      ...(c.live ? { live: c.live } : {}),
      ...(c.room ? { room: c.room } : {}),
    }
  }
  return collections
}

/**
 * A manifest made before 2026-12-22 can lack collections its data model has: a rebuild made a new data model and kept
 * the manifest's old ones, and the next edit, which reads the data from the manifest, would drop them. Edits change
 * both together, so differing names only come from that.
 */
function withDataCollections(m: AppManifest, data: DataModel | undefined): AppManifest {
  const names = (xs: string[]) => [...xs].sort().join(",")
  if (!data || names(Object.keys(m.collections)) === names(data.collections.map((c) => c.name))) return m
  return withRoles({ ...m, collections: collectionsFrom(data, m.screens) }, data)
}

/** The manifest with the data model's roles: its collections' rules name them. */
const withRoles = (m: AppManifest, data: DataModel): AppManifest => (data.roles ? { ...m, roles: data.roles } : m)

/** Builds a manifest from an existing project's plan and app document. Only screens the plan AND the doc agree exist: a screen the plan once had but that was never actually built (its build failed, or an earlier plan revision dropped it before building) must not become a manifest entry with no file behind it — nav/layout would then point at a route nothing ever wrote. */
export function fromLegacy(plan: AppPlan, doc: AppDoc): AppManifest {
  const built = new Set(doc.screens.filter((s) => s.state === "ready" && s.code).map((s) => s.id))
  const builtPlanScreens = plan.screens.filter((s) => built.has(s.id))
  const targeted = new Set(builtPlanScreens.flatMap((s) => s.navigatesTo))
  const screens: AppManifest["screens"] = {}
  for (const s of builtPlanScreens) {
    const takesId = s.presentation !== "tab" && (s.presentation === "modal" || targeted.has(s.id))
    // What old screens were written against: the plain name match, without screenRecord's parent rule.
    const collection = takesId ? matchCollection(s, doc.data?.collections ?? [])?.name : undefined
    screens[s.id] = {
      title: s.name,
      presentation: s.presentation,
      ...(takesId ? { params: { id: "string" as const } } : {}),
      ...(s.presentation === "tab" ? { icon: guessIcon(s) } : {}),
      ...(collection ? { collection } : {}),
    }
  }
  const tabs = builtPlanScreens.filter((s) => s.presentation === "tab").map((s) => s.id)
  const initial = tabs[0] ?? builtPlanScreens[0]?.id ?? "home"

  return {
    schemaVersion: 2,
    app: { name: plan.appName, slug: slug(plan.appName) },
    screens,
    navigation: { tabs, initial },
    collections: doc.data ? collectionsFrom(doc.data, screens) : {},
    ...(doc.data?.roles ? { roles: doc.data.roles } : {}),
    allowedPackages: [...ALLOWED_PACKAGES],
  }
}

/** Version 2 only added optional navigation (drawer, within, group), so a version 1 manifest upgrades by its number alone, placing every file where it was. */
export const upgradeManifest = (m: AppManifest): AppManifest => (m.schemaVersion === 2 ? m : { ...m, schemaVersion: 2 })

/** The project's manifest, migrating lazily (and only in memory; the caller commits it like any other change) the first time something touches a project that doesn't have one yet. */
export function ensureManifest(doc: AppDoc, plan: AppPlan | null): AppManifest | undefined {
  const manifest = doc.manifest ? withDataCollections(upgradeManifest(doc.manifest), doc.data) : plan ? fromLegacy(plan, doc) : undefined
  return manifest && plan ? withHome(manifest, plan.screens.map((s) => s.id)) : manifest
}

/**
 * Turns a plan change that only adds screens (lib/agent/orchestrator.ts
 * onlyAddsScreens already decided this) into the manifest_patch ops for
 * those additions: one "add" per new screen, plus adding tab screens to
 * navigation.tabs. Lets a plan that only adds screens go through the
 * gateway as a fast "additive" patch instead of a full AI-written rebuild
 * (fixes.txt #9, "screen added but not showing").
 */
function patchForAddedScreens(manifest: AppManifest, referencePlan: AppPlan, added: PlanScreen[], data: DataModel | undefined): JsonPatchOp[] {
  const ops: JsonPatchOp[] = []
  // The collections the screens are written against: the new data model when a rebuild made one.
  const collections = data?.collections ?? Object.entries(manifest.collections).map(([name, c]) => ({ name, label: c.label, fields: Object.entries(c.fields).map(([f, d]) => ({ name: f, ...d })) }))
  for (const s of added) {
    const takesId = !s.carries && s.presentation !== "tab" && (s.presentation === "modal" || referencePlan.screens.some((o) => o.navigatesTo.includes(s.id)))
    // The same record routeContracts tells the screens about, so later edits read what the screens were written for.
    // Only a screen about a record takes its id: the rest are told "no params", and an id they were never written to
    // read made every go() to them (sign-in, checkout, history) fail the type check.
    const record = takesId ? screenRecord(s, collections) : undefined
    const apiItem = takesId && !record && screenApiItem(s, referencePlan.server ?? manifest.server)
    ops.push({
      op: "add",
      path: `/screens/${s.id}`,
      value: {
        title: s.name,
        presentation: s.presentation,
        ...(record || apiItem ? { params: { id: "string" as const } } : {}),
        ...(s.presentation === "tab" ? { icon: guessIcon(s) } : {}),
        ...(record ? { collection: record.collection } : {}),
      },
    })
    if (s.presentation === "tab" && !manifest.navigation.tabs.includes(s.id)) ops.push({ op: "add", path: "/navigation/tabs/-", value: s.id })
  }
  return ops
}

export function addedScreensToPatch(manifest: AppManifest, prevPlan: AppPlan, nextPlan: AppPlan): JsonPatchOp[] {
  const prevIds = new Set(prevPlan.screens.map((s) => s.id))
  const added = nextPlan.screens.filter((s) => !prevIds.has(s.id))
  return patchForAddedScreens(manifest, nextPlan, added, undefined)
}

/** Drops manifest screens that no longer have a matching plan screen (a replan that removed one), and fixes up navigation.tabs/initial accordingly. */
function pruneRemovedScreens(manifest: AppManifest, plan: AppPlan): AppManifest {
  const planIds = new Set(plan.screens.map((s) => s.id))
  const keptIds = Object.keys(manifest.screens).filter((id) => planIds.has(id))
  if (keptIds.length === Object.keys(manifest.screens).length) return manifest
  const screens = Object.fromEntries(keptIds.map((id) => [id, manifest.screens[id]]))
  const tabs = manifest.navigation.tabs.filter((id) => screens[id])
  const initial = screens[manifest.navigation.initial] ? manifest.navigation.initial : (tabs[0] ?? keptIds[0] ?? manifest.navigation.initial)
  return { ...manifest, screens, navigation: { ...manifest.navigation, tabs, initial } }
}

/**
 * Keeps the project's manifest in step with its plan across a rebuild
 * (lib/agent/orchestrator.ts runGeneration): screens the plan removed are
 * dropped, and screens the plan added (whether this is the "additive" fast
 * path or a fresh replan) are added with the same heuristics fromLegacy
 * uses. Every screen that survives keeps its existing manifest entry
 * untouched, so manifest-only edits (a renamed tab, a chosen icon, a
 * collection link) made through manifest_patch are never reverted by a
 * later rebuild.
 */
export function syncManifest(doc: AppDoc, plan: AppPlan): AppManifest {
  // A brand-new project has no manifest yet, and fromLegacy conservatively
  // keeps it empty (nothing is built yet, by definition, before this
  // project's first build runs). Route it through the same "added screens"
  // reconciliation below as any other plan change, so every plan screen
  // gets a manifest entry (and nav coverage) before the build loop starts,
  // instead of staying permanently missing once screens are, in fact, built
  // (a screen whose manifest entry never arrives gets dropped by the first
  // repair that round-trips the doc through the manifest, since a repair
  // only keeps screens the manifest still lists).
  const base = doc.manifest ?? fromLegacy(plan, doc)
  const pruned = pruneRemovedScreens(base, plan)
  const added = plan.screens.filter((s) => !pruned.screens[s.id])
  const next = added.length ? applyPatch(pruned, patchForAddedScreens(pruned, plan, added, doc.data)).doc ?? pruned : pruned
  // A rebuild may have made a new data model (a plan change that adds comments): the manifest follows it.
  const collections = doc.data ? collectionsFrom(doc.data, next.screens) : next.collections
  const priced = withPlanCurrency(doc.data ? withRoles({ ...next, collections }, doc.data) : next, plan)
  const placed = fixDanglingInitial(withPlanPlacement(JSON.stringify(priced) === JSON.stringify(next) ? next : priced, plan))
  return withPlanServer(withHome(placed, plan.screens.map((s) => s.id)), plan, doc.backend.provider !== "local")
}

/**
 * The plan's APIs and AI join the manifest's; one an edit already changed keeps the edit's version. The plan's AI joins
 * only an app connected to a backend: the AI runs on it, so an app without one never gets AI.
 */
function withPlanServer(manifest: AppManifest, plan: AppPlan, connected: boolean): AppManifest {
  if (!plan.server) return manifest
  const current = manifest.server
  const planAi = connected ? plan.server.ai : undefined
  const ai = planAi || current?.ai ? { tasks: { ...planAi?.tasks, ...current?.ai?.tasks }, chats: { ...planAi?.chats, ...current?.ai?.chats } } : undefined
  const server = { secrets: { ...plan.server.secrets, ...current?.secrets }, apis: { ...plan.server.apis, ...current?.apis }, ...(ai ? { ai } : {}) }
  return JSON.stringify(server) === JSON.stringify(current) ? manifest : { ...manifest, server }
}

/** Payments are taken in the provider's currency, whatever was planned. A currency an edit changed stays changed. */
function withPlanCurrency(manifest: AppManifest, plan: AppPlan): AppManifest {
  const paid = Object.values(manifest.collections).some((c) => c.payment)
  const currency = paid ? PAYMENT_PROVIDERS[APP_PAYMENT_PROVIDER].currency : manifest.app.currency ?? plan.currency
  return currency ? { ...manifest, app: { ...manifest.app, currency } } : manifest
}

/** Where screens sit, what a step is handed and whether the tabs are a drawer are the plan's to decide (edits are told to leave them), so every rebuild takes them from it. */
function withPlanPlacement(manifest: AppManifest, plan: AppPlan): AppManifest {
  const planned = new Map(plan.screens.map((s) => [s.id, s]))
  const screens = Object.fromEntries(
    Object.entries(manifest.screens).map(([id, screen]) => {
      const { within: _within, group: _group, top: _top, topLabel: _topLabel, roles: _roles, ...rest } = screen
      const p = planned.get(id)
      // An edit may have added roles of its own to a screen the plan says nothing about.
      const roles = (p?.roles ?? screen.roles)?.filter((role) => manifest.roles?.[role])
      const placement = { within: p?.within, group: p?.group, top: p?.top, topLabel: p?.topLabel, roles: roles?.length ? roles : undefined }
      const params = p?.carries && { ...rest.params, ...Object.fromEntries(p.carries.map((name) => [name, "string" as const])) }
      return [id, { ...rest, ...(params ? { params } : {}), ...Object.fromEntries(Object.entries(placement).filter(([, v]) => v !== undefined)) }]
    })
  )
  const { drawer: _drawer, ...navigation } = manifest.navigation
  const next = { ...manifest, screens, navigation: plan.drawer ? { ...navigation, drawer: true } : navigation }
  return JSON.stringify(next) === JSON.stringify(manifest) ? manifest : next
}

/**
 * Real bug: fromLegacy's own fallback for `navigation.initial` (when nothing
 * is built yet and there's no tab screen) is a placeholder id that isn't
 * guaranteed to ever become a real screen. pruneRemovedScreens only revisits
 * `initial` when it actually drops a screen, so a manifest that reaches here
 * with an `initial` that was *never* valid (not one a removal just broke)
 * slips through untouched, and `app/index.tsx` ends up redirecting to a
 * route nothing builds — an "unmatched route" on every device, forever,
 * since nothing else ever rechecks it once the manifest exists.
 */
function fixDanglingInitial(manifest: AppManifest): AppManifest {
  if (manifest.screens[manifest.navigation.initial]) return manifest
  const ids = Object.keys(manifest.screens)
  // Prefer a tab, then any screen that doesn't need a param (a detail/modal
  // screen can't be where the app opens with nothing to show it yet).
  const initial = manifest.navigation.tabs.find((id) => manifest.screens[id]) ?? ids.find((id) => !manifest.screens[id].params) ?? ids[0]
  if (!initial) return manifest
  return { ...manifest, navigation: { ...manifest.navigation, initial } }
}
