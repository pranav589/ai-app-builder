// The app's declared structure: screens, navigation, data model and allowed
// packages. A superset of today's AppPlan + DataModel + theme selection.
// The compiler (compile.ts) turns a validated manifest into the files that
// hold the app together; the AI never writes those files, only the manifest
// (via manifest_patch, from Phase 2's gateway) and the screens themselves.
//
// Ported from poc/verified-code/src/core/manifest.ts, adapted to this app's
// real shape: kebab-case screen ids (not camelCase), collections (not
// PascalCase entities) matching lib/app-runtime/data-model.ts's DataModel,
// and an Ionicons name per tab instead of a theme/entity system of its own
// (theme switching and field types already exist here and are reused as-is).

import { z } from "zod"

import { ICONS } from "@app/shared/app-project/icons"
import { ALLOWED_PACKAGES } from "@app/shared/app-project/project"
import { isPartyRule, isRoleRule, ruleProblem } from "@app/shared/app-runtime/access"
import { FIELD_TYPES } from "@app/shared/app-runtime/data-model"
import { liveProblem, MAX_LIVE } from "@app/shared/app-runtime/live-rule"
import { MAX_ROOMS, ROOM_VALUES, roomProblem } from "@app/shared/app-runtime/room-rule"
import { MAX_NOTIFY, notifyRuleProblems, type PushMessage } from "@app/shared/app-runtime/notify-rule"
import { paymentRuleProblems } from "@app/shared/app-runtime/payment-rule"
import { MAX_SCHEDULE, scheduleRuleProblems } from "@app/shared/app-runtime/schedule-rule"
import { reminderRuleProblems } from "@app/shared/app-runtime/reminder-rule"
import { roleProblems, rolesNamed } from "@app/shared/app-runtime/roles"
import { serverProblems, serverSchema } from "./server"
import type { Diagnostic, JsonPatchOp } from "@app/shared/verify/types"

const SCREEN_ID = /^[a-z][a-z0-9-]*$/
const MAX_TABS = 5
const MAX_DRAWER = 8
// The folders the main destinations live in (routes.ts mainFolder): a group of the same name would share them.
const RESERVED_GROUPS = new Set(["tabs", "drawer"])
const ICON_NAMES = new Set(ICONS.map((i) => i.ion))

const screenId = z.string().regex(SCREEN_ID, "must be kebab-case, starting with a lowercase letter")
const roleName = z.string().max(30)
const paramType = z.enum(["string", "number"])
const fieldType = z.enum(FIELD_TYPES)

export const manifestScreenSchema = z
  .object({
    title: z.string().min(1).max(60),
    presentation: z.enum(["tab", "stack", "modal"]),
    params: z.record(z.string(), paramType).optional(),
    /** An Ionicons name (lib/app-project/icons.ts ICONS[].ion), required for tab screens. */
    icon: z.string().optional(),
    /** Which collection this screen is about (its `id` param, if any, is that collection's record id). Render-gate sample data and prompts use this instead of guessing by name. */
    collection: z.string().optional(),
    /** A "stack" screen pushed inside these main destinations' own stacks, so the tab bar (or drawer) stays put under it: inside whichever one it was opened from. */
    within: z.array(screenId).min(1).optional(),
    /** A "stack" screen shown as one of this main destination's top tabs (swipeable, under the top tab bar), after the destination's own screen. */
    top: screenId.optional(),
    /** A main destination with top tabs: its own screen's label among them, when not its title (a "Bookings" tab opening on "Upcoming"). */
    topLabel: z.string().min(1).max(24).optional(),
    /** A "stack" screen in this route group, with a stack of its own: a sign-in or onboarding flow kept apart from the app. */
    group: screenId.optional(),
    /** Only people with one of these roles see the screen (and its tab); everyone when absent. */
    roles: z.array(roleName).min(1).optional(),
  })
  .strict()

export const manifestFieldSchema = z
  .object({
    type: fieldType,
    label: z.string().max(40).optional(),
    options: z.array(z.string()).max(12).optional(),
    /** "relation" fields: the collection whose record id this field holds, and what deleting that record does (default setNull). */
    to: z.string().optional(),
    onDelete: z.enum(["cascade", "setNull", "restrict"]).optional(),
  })
  .strict()

const derivedField = z.union([z.object({ count: z.string() }).strict(), z.object({ exists: z.string(), by: z.literal("owner") }).strict()])

const roleRule = z.object({ role: z.union([roleName, z.array(roleName).min(1)]), owner: z.literal(true).optional() }).strict()
const accessRule = z.union([z.enum(["public", "signedIn", "owner", "none"]), z.object({ member: z.string().max(80) }).strict(), z.object({ party: z.string().max(40) }).strict(), roleRule])
const accessSetting = z.union([
  z.enum(["open", "shared", "private"]),
  z.object({ read: accessRule, create: accessRule, update: accessRule, delete: accessRule }).strict(),
])

const fieldName = z.string().max(40)
const reminderRule = z
  .object({
    time: fieldName.optional(),
    days: fieldName.optional(),
    date: fieldName.optional(),
    minutesBefore: z.union([z.number().int().min(0), fieldName]).optional(),
    on: fieldName.optional(),
    skip: fieldName.optional(),
    title: z.string().max(80).optional(),
    body: z.string().max(160).optional(),
    opens: screenId.optional(),
  })
  .strict()

const pushMessage = {
  to: z.array(z.string().max(130)).min(1).max(2),
  title: z.string().min(1).max(80),
  body: z.string().max(160).optional(),
  opens: screenId.optional(),
  openId: fieldName.optional(),
}

const notifyRule = z
  .object({
    on: z.enum(["create", "update"]),
    when: z
      .object({ field: fieldName.optional(), becomes: z.union([z.string().max(60), z.number(), z.boolean()]).optional(), mutual: z.literal(true).optional() })
      .strict()
      .optional(),
    ...pushMessage,
  })
  .strict()

const plainValues = z.record(fieldName, z.union([z.string().max(60), z.number(), z.boolean()]))

const scheduleRule = z
  .object({
    at: z.object({ field: fieldName, minutes: z.number().int().optional() }).strict(),
    match: plainValues.optional(),
    notify: z.object(pushMessage).strict().optional(),
    set: plainValues.optional(),
    delete: z.literal(true).optional(),
  })
  .strict()

const paymentRule = z
  .object({
    label: z.string().min(1).max(60),
    price: z.string().max(80).optional(),
    quantity: fieldName.optional(),
    items: z.object({ collection: z.string().max(40), price: z.string().max(80), quantity: fieldName.optional() }).strict().optional(),
    paid: fieldName,
  })
  .strict()

const roomRule = z
  .object({
    presence: z.literal(true).optional(),
    typing: z.literal(true).optional(),
    events: z.record(z.string(), z.record(z.string(), z.enum(ROOM_VALUES))).optional(),
  })
  .strict()

export const manifestCollectionSchema = z
  .object({
    label: z.string().min(1).max(40),
    fields: z.record(z.string(), manifestFieldSchema),
    seed: z.array(z.record(z.string(), z.unknown())).max(50).default([]),
    access: accessSetting.optional(),
    unique: z.array(z.array(z.string()).min(1).max(3)).max(4).optional(),
    derived: z.record(z.string(), derivedField).optional(),
    reminder: reminderRule.optional(),
    notify: z.array(notifyRule).max(MAX_NOTIFY).optional(),
    schedule: z.array(scheduleRule).max(MAX_SCHEDULE).optional(),
    payment: paymentRule.optional(),
    live: z.literal(true).optional(),
    room: roomRule.optional(),
  })
  .strict()

const appRole = z.object({ label: z.string().min(1).max(30), join: z.enum(["self", "given"]), grantedBy: z.array(roleName).optional() }).strict()

export const manifestSchema = z
  .object({
    // 2 added drawer, within and group; a version 1 manifest is a valid version 2 one without them.
    schemaVersion: z.union([z.literal(1), z.literal(2)]),
    app: z.object({ name: z.string().min(1).max(60), slug: z.string().regex(/^[a-z0-9-]+$/),
      /** The one currency every amount in the app is in (an ISO code); absent when it shows no money, or several currencies. */
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    }).strict(),
    screens: z.record(screenId, manifestScreenSchema),
    navigation: z
      .object({
        /** The main destinations: tabs, or a drawer's items when `drawer` is set. */
        tabs: z.array(screenId).max(MAX_DRAWER),
        initial: screenId,
        /** Where a signed-in person lands in an app without tabs. Named here because "the first screen" means nothing once stored: the database doesn't keep the order of an object's keys. */
        home: screenId.optional(),
        drawer: z.boolean().optional(),
        /** The one platform the app's own tab bar (tab-bar.ts) is used on; both when absent. */
        tabBarOn: z.enum(["android", "ios"]).optional(),
      })
      .strict(),
    collections: z.record(z.string(), manifestCollectionSchema).default({}),
    /** The kinds of people who see or may do what others can't. */
    roles: z.record(roleName, appRole).optional(),
    allowedPackages: z.array(z.string()).default([...ALLOWED_PACKAGES]),
    server: serverSchema.optional(),
  })
  .strict()

export type AppManifest = z.infer<typeof manifestSchema>
export type ManifestScreen = z.infer<typeof manifestScreenSchema>
export type ManifestCollection = z.infer<typeof manifestCollectionSchema>

const issue = (path: string, code: string, message: string): Diagnostic => ({
  gate: "manifest",
  code,
  severity: "error",
  message: `${path}: ${message}`,
})

/** Schema plus reference checks, with fix-friendly messages. Pure: runs the same on server and browser. */
export function validateManifest(raw: unknown): { manifest?: AppManifest; diagnostics: Diagnostic[] } {
  const parsed = manifestSchema.safeParse(raw)
  if (!parsed.success) {
    return { diagnostics: parsed.error.issues.map((i) => issue("/" + i.path.join("/"), "schema", i.message)) }
  }
  const m = parsed.data
  const out: Diagnostic[] = []
  const screenIds = Object.keys(m.screens)
  const collectionNames = Object.keys(m.collections)

  for (const tab of m.navigation.tabs) {
    if (!m.screens[tab]) out.push(issue("/navigation/tabs", "unknown_screen", `Tab "${tab}" is not a screen. Screens: ${screenIds.join(", ") || "none"}.`))
    else if (m.screens[tab].presentation !== "tab") out.push(issue(`/screens/${tab}/presentation`, "tab_presentation", `Screen "${tab}" is in navigation.tabs, so its presentation must be "tab".`))
  }
  for (const [id, s] of Object.entries(m.screens)) {
    if (s.presentation === "tab") {
      if (!m.navigation.tabs.includes(id)) out.push(issue("/navigation/tabs", "tab_missing", `Screen "${id}" has presentation "tab" but is not listed in navigation.tabs.`))
      if (s.params && Object.keys(s.params).length) out.push(issue(`/screens/${id}/params`, "tab_params", `Tab screen "${id}" cannot take params.`))
      if (!s.icon) out.push(issue(`/screens/${id}/icon`, "missing_icon", `Tab screen "${id}" needs an icon.`))
    }
    if (s.icon && !ICON_NAMES.has(s.icon)) out.push(issue(`/screens/${id}/icon`, "unknown_icon", `Icon "${s.icon}" isn't in the icon vocabulary. Known icons: ${[...ICON_NAMES].join(", ")}.`))
    if (s.collection && !m.collections[s.collection]) out.push(issue(`/screens/${id}/collection`, "unknown_collection", `Screen "${id}" refers to collection "${s.collection}", which does not exist. Collections: ${collectionNames.join(", ") || "none"}.`))
  }
  if (!m.screens[m.navigation.initial]) out.push(issue("/navigation/initial", "unknown_screen", `Initial screen "${m.navigation.initial}" does not exist.`))
  const max = m.navigation.drawer ? MAX_DRAWER : MAX_TABS
  const count = m.navigation.tabs.length
  if (count === 1 || count > max || (m.navigation.drawer && count < 2))
    out.push(issue("/navigation/tabs", "tab_count", m.navigation.drawer ? `A drawer needs 2-${MAX_DRAWER} items.` : `Use 0 or 2-${MAX_TABS} tabs, not ${count}.`))
  out.push(...nestingIssues(m))

  for (const [name, c] of Object.entries(m.collections)) {
    if (c.reminder) {
      const at = `/collections/${name}/reminder`
      for (const problem of reminderRuleProblems(c.reminder, Object.entries(c.fields).map(([f, d]) => ({ name: f, type: d.type })))) out.push(issue(at, "reminder_rule", problem))
      const { opens } = c.reminder
      if (opens && !m.screens[opens]) out.push(issue(at, "reminder_screen", `"opens" names the screen "${opens}", which does not exist. Screens: ${screenIds.join(", ") || "none"}.`))
    }
    for (const f of Object.keys(c.fields)) {
      if (f === "id" || f === "createdAt" || f === "updatedAt" || f === "ownerId") out.push(issue(`/collections/${name}/fields/${f}`, "reserved_field", `"${f}" is added automatically; remove it from the manifest.`))
    }
    c.seed.forEach((row, i) => {
      for (const k of Object.keys(row)) {
        if (k !== "id" && k !== "createdAt" && !c.fields[k]) out.push(issue(`/collections/${name}/seed/${i}/${k}`, "unknown_field", `Seed row ${i} of "${name}" has field "${k}", which "${name}" does not declare.`))
      }
    })
  }
  out.push(...relationIssues(m), ...notifyIssues(m), ...scheduleIssues(m), ...paymentIssues(m), ...liveIssues(m), ...roomIssues(m), ...memberIssues(m), ...roleIssues(m))
  if (m.server) out.push(...serverProblems(m.server).map((p) => issue(p.path, "server_secret", p.message)))
  return { manifest: out.length ? undefined : m, diagnostics: out }
}

/** A main destination's own screen and up to this many more as top tabs: past that the labels no longer fit a phone. */
export const MAX_TOP_TABS = 4

/** `within`, `top` and `group` place "stack" screens (routes.ts); each must name something that can hold them. */
function nestingIssues(m: AppManifest): Diagnostic[] {
  const out: Diagnostic[] = []
  for (const [id, s] of Object.entries(m.screens)) {
    if ((s.within || s.top || s.group) && s.presentation !== "stack") out.push(issue(`/screens/${id}`, "nesting_presentation", `Only "stack" screens can have "within", "top" or "group"; "${id}" is a ${s.presentation} screen.`))
    if ([s.within, s.top, s.group].filter(Boolean).length > 1) out.push(issue(`/screens/${id}`, "nesting_both", `Screen "${id}" has more than one of "within", "top" and "group"; give it one.`))
    if (s.top && !m.navigation.tabs.includes(s.top))
      out.push(issue(`/screens/${id}/top`, "top_target", `"top" must name a main destination (navigation.tabs: ${m.navigation.tabs.join(", ") || "none"}); "${s.top}" is not one.`))
    for (const host of new Set(s.within ?? []))
      if (!m.navigation.tabs.includes(host))
        out.push(issue(`/screens/${id}/within`, "within_target", `"within" must name main destinations (navigation.tabs: ${m.navigation.tabs.join(", ") || "none"}); "${host}" is not one.`))
    if (s.group && RESERVED_GROUPS.has(s.group)) out.push(issue(`/screens/${id}/group`, "group_name", `Group "${s.group}" is the folder the app's main navigation uses; pick another name, like "auth" or "onboarding".`))
  }
  for (const tab of m.navigation.tabs) {
    const tops = Object.keys(m.screens).filter((id) => m.screens[id].top === tab)
    if (tops.length > MAX_TOP_TABS) out.push(issue(`/screens/${tops[MAX_TOP_TABS]}/top`, "top_count", `"${tab}" has ${tops.length} top tabs besides its own screen; at most ${MAX_TOP_TABS} fit.`))
  }
  return out
}

const collectionShapes = (m: AppManifest) =>
  Object.entries(m.collections).map(([name, c]) => ({ name, access: c.access, fields: Object.entries(c.fields).map(([f, d]) => ({ name: f, ...d })) }))

/** Members-only rules must name a membership collection and a group every record can be traced to; party rules, a relation to the other party's record. */
function memberIssues(m: AppManifest): Diagnostic[] {
  const all = collectionShapes(m)
  return all.flatMap((c) =>
    (["read", "create", "update", "delete"] as const).flatMap((action) => {
      const rule = typeof c.access === "object" ? c.access[action] : undefined
      const problem = rule && ruleProblem(rule, action, c.name, all)
      return rule && problem ? [issue(`/collections/${c.name}/access/${action}`, isRoleRule(rule) ? "role_rule" : isPartyRule(rule) ? "party_rule" : "member_rule", problem)] : []
    })
  )
}

/** Roles: how each is given must hold, and every role a collection names must exist. */
function roleIssues(m: AppManifest): Diagnostic[] {
  const roles = m.roles ?? {}
  const unknown = Object.entries(m.collections).flatMap(([name, c]) =>
    rolesNamed({ name, ...c }).filter((role) => !roles[role]).map((role) => issue(`/collections/${name}`, "unknown_role", `"${name}" names the role "${role}", which does not exist. Add it under "roles", or use one of: ${Object.keys(roles).join(", ") || "none yet"}.`))
  )
  const screens = Object.entries(m.screens).flatMap(([id, s]) => (s.roles ?? []).filter((role) => !roles[role]).map((role) => issue(`/screens/${id}/roles`, "unknown_role", `Screen "${id}" is for the role "${role}", which does not exist. Roles: ${Object.keys(roles).join(", ") || "none yet"}.`)))
  const top = Object.entries(m.screens).flatMap(([id, s]) => (s.top && s.roles ? [issue(`/screens/${id}/roles`, "role_screen", `"${id}" is a top tab, which shows to everyone who sees its section. Give "roles" to the section's own screen instead.`)] : []))
  // Someone with no role, or one still waiting for theirs, needs somewhere to be.
  const mains = m.navigation.tabs.length ? m.navigation.tabs : [m.navigation.home ?? m.navigation.initial]
  const closed = mains.every((id) => m.screens[id]?.roles) ? [issue("/navigation", "role_screen", `Every main screen (${mains.join(", ")}) is only for some roles, so someone without one would have nowhere to go. Leave "roles" off at least one, such as the profile.`)] : []
  const accounts = Object.keys(roles).length && !Object.values(m.collections).some((c) => c.access) ? [issue("/roles", "role", `Roles belong to people who sign in, and no collection has "access" rules. Give the collections their access first.`)] : []
  return [...screens, ...top, ...closed, ...accounts, ...roleProblems(roles).map(({ role, problem }) => issue(`/roles/${role}`, "role", problem)), ...unknown]
}

const issueCollections = (m: AppManifest) => Object.entries(m.collections).map(([name, c]) => ({ name, access: c.access, fields: Object.entries(c.fields).map(([f, d]) => ({ name: f, ...d })) }))
type IssueCollection = ReturnType<typeof issueCollections>[number]

/** A push's tap must open a screen that exists and takes the id it is given. */
function tapIssues(message: PushMessage, c: IssueCollection, m: AppManifest, at: string): Diagnostic[] {
  if (!message.opens) return []
  const screen = m.screens[message.opens]
  const params = Object.entries(screen?.params ?? {})
  const about = message.openId && message.openId !== "id" ? c.fields.find((f) => f.name === message.openId)?.to : c.name
  if (!screen) return [issue(at, "notify_screen", `"opens" names the screen "${message.opens}", which does not exist. Screens: ${Object.keys(m.screens).join(", ") || "none"}.`)]
  if (params.length && (params.length > 1 || params[0][0] !== "id" || params[0][1] !== "string")) return [issue(at, "notify_screen", `"opens" must name a screen that takes no params or only a string "id"; "${message.opens}" takes more.`)]
  if (params.length && screen.collection && about && screen.collection !== about)
    return [issue(at, "notify_screen", `"${message.opens}" shows a "${screen.collection}" record, but it would be given the id of a "${about}" one. Set "openId" to the relation field that points at "${screen.collection}".`)]
  return []
}

/** Notify rules: recipients, conditions and texts must resolve, and a tap must open a screen with the id it expects. */
function notifyIssues(m: AppManifest): Diagnostic[] {
  const all = issueCollections(m)
  return all.flatMap((c) =>
    (m.collections[c.name].notify ?? []).flatMap((rule, i) => {
      const at = `/collections/${c.name}/notify/${i}`
      return [...notifyRuleProblems(rule, c, all).map((problem) => issue(at, "notify_rule", problem)), ...tapIssues(rule, c, m, at)]
    })
  )
}

/** Schedule rules: the moment, values and any push must resolve. */
function scheduleIssues(m: AppManifest): Diagnostic[] {
  const all = issueCollections(m)
  return all.flatMap((c) =>
    (m.collections[c.name].schedule ?? []).flatMap((rule, i) => {
      const at = `/collections/${c.name}/schedule/${i}`
      return [...scheduleRuleProblems(rule, c, all).map((problem) => issue(at, "schedule_rule", problem)), ...(rule.notify ? tapIssues(rule.notify, c, m, `${at}/notify`) : [])]
    })
  )
}

/** Payment rules: the paid field, the price path and the lines must resolve, and the price must be out of the payer's reach. */
function paymentIssues(m: AppManifest): Diagnostic[] {
  const all = issueCollections(m)
  return all.flatMap((c) => {
    const rule = m.collections[c.name].payment
    return rule ? paymentRuleProblems(rule, c, all).map((problem) => issue(`/collections/${c.name}/payment`, "payment_rule", problem)) : []
  })
}

/** Live collections: few, and only ones other people (or the app's server) change. */
function liveIssues(m: AppManifest): Diagnostic[] {
  const live = Object.entries(m.collections).filter(([, c]) => c.live)
  const out = live.flatMap(([name, c]) => {
    const problem = liveProblem({ name, ...c })
    return problem ? [issue(`/collections/${name}/live`, "live_rule", problem)] : []
  })
  if (live.length > MAX_LIVE) out.push(issue("/collections", "live_rule", `At most ${MAX_LIVE} collections can be "live", not ${live.length} (${live.map(([name]) => name).join(", ")}). Keep it on the ones people watch.`))
  return out
}

/** Rooms: few, on records people share, with usable event names. */
function roomIssues(m: AppManifest): Diagnostic[] {
  const rooms = Object.entries(m.collections).filter(([, c]) => c.room)
  const out = rooms.flatMap(([name, c]) => {
    const problem = roomProblem({ name, ...c })
    return problem ? [issue(`/collections/${name}/room`, "room_rule", problem)] : []
  })
  if (rooms.length > MAX_ROOMS) out.push(issue("/collections", "room_rule", `At most ${MAX_ROOMS} collections can have a "room", not ${rooms.length} (${rooms.map(([name]) => name).join(", ")}).`))
  return out
}

/** Relations, unique sets and derived fields: every reference must resolve, with messages the AI can act on. */
function relationIssues(m: AppManifest): Diagnostic[] {
  const out: Diagnostic[] = []
  const collections = m.collections
  const names = Object.keys(collections)
  const known = names.join(", ") || "none"
  const seedIds = Object.fromEntries(names.map((n) => [n, new Set(collections[n].seed.map((r) => String(r.id)))]))

  for (const [name, c] of Object.entries(collections)) {
    for (const [fname, f] of Object.entries(c.fields)) {
      const at = `/collections/${name}/fields/${fname}`
      if (f.type !== "relation") {
        if (f.to || f.onDelete) out.push(issue(at, "relation_only", `"to" and "onDelete" only apply to fields of type "relation".`))
        continue
      }
      if (!f.to) out.push(issue(at, "relation_target", `A relation field needs "to": the collection it points at. Collections: ${known}.`))
      else if (!collections[f.to]) out.push(issue(at, "relation_target", `Relation "${fname}" points at "${f.to}", which is not a collection. Collections: ${known}.`))
      else {
        c.seed.forEach((row, i) => {
          const v = row[fname]
          if (v !== undefined && v !== null && v !== "" && !seedIds[f.to!].has(String(v)))
            out.push(issue(`/collections/${name}/seed/${i}/${fname}`, "dangling_relation", `Seed row ${i} of "${name}" sets ${fname} to "${String(v)}", but "${f.to}" has no seed record with that id.`))
        })
      }
    }
    for (const set of c.unique ?? []) {
      for (const n of set) if (n !== "ownerId" && !c.fields[n]) out.push(issue(`/collections/${name}/unique`, "unknown_field", `Unique set [${set.join(", ")}] names "${n}", which "${name}" does not declare.`))
    }
    const derived = Object.entries(c.derived ?? {})
    if (derived.length > 4) out.push(issue(`/collections/${name}/derived`, "too_many_derived", `At most 4 derived fields per collection; "${name}" has ${derived.length}.`))
    for (const [dname, d] of derived) {
      const at = `/collections/${name}/derived/${dname}`
      if (c.fields[dname] || dname === "id" || dname === "ownerId" || dname === "createdAt" || dname === "updatedAt") out.push(issue(at, "derived_name", `"${dname}" is already a field name.`))
      const ref = "count" in d ? d.count : d.exists
      const [coll, field] = ref.split(".")
      const target = collections[coll]?.fields[field]
      if (!target || target.type !== "relation" || target.to !== name)
        out.push(issue(at, "derived_source", `"${ref}" must be "<collection>.<relation field>" where that field is a relation pointing at "${name}".`))
    }
  }

  return out
}

// ---------------------------------------------------------------- JSON Patch (RFC 6902 subset)

const unescape = (s: string) => s.replace(/~1/g, "/").replace(/~0/g, "~")

/** Applies a JSON Patch subset (add/replace/remove) to a plain object/array tree. Never mutates `doc`. */
export function applyPatch<T>(doc: T, ops: JsonPatchOp[]): { doc?: T; error?: string } {
  const root = structuredClone(doc) as unknown
  for (const op of ops) {
    if (!op.path.startsWith("/")) return { error: `Patch path "${op.path}" must start with "/".` }
    const parts = op.path.slice(1).split("/").map(unescape)
    const last = parts.pop()
    if (last === undefined) return { error: `Patch path "${op.path}" has no target.` }
    let parent: unknown = root
    for (const p of parts) {
      if (parent == null || typeof parent !== "object" || !(p in parent)) return { error: `Patch path "${op.path}" does not exist (missing "${p}").` }
      parent = (parent as Record<string, unknown>)[p]
    }
    if (parent == null || typeof parent !== "object") return { error: `Patch path "${op.path}" has no container.` }
    if (Array.isArray(parent)) {
      const i = last === "-" ? parent.length : Number(last)
      if (!Number.isInteger(i) || i < 0 || i > parent.length) return { error: `Patch index "${last}" is out of range at "${op.path}".` }
      if (op.op === "add") parent.splice(i, 0, op.value)
      else if (op.op === "replace") {
        if (i >= parent.length) return { error: `Nothing to replace at "${op.path}".` }
        parent[i] = op.value
      } else {
        if (i >= parent.length) return { error: `Nothing to remove at "${op.path}".` }
        parent.splice(i, 1)
      }
    } else {
      const container = parent as Record<string, unknown>
      if ((op.op === "remove" || op.op === "replace") && !(last in container)) return { error: `Nothing to ${op.op} at "${op.path}".` }
      if (op.op === "remove") delete container[last]
      else container[last] = op.value
    }
  }
  return { doc: root as T }
}
