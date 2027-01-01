// Access rules for a collection's records (docs/relational-data-design.md §5). Pure, so the op
// dispatcher (backend/src/services/app-backend/app-ops.ts, copied into self-host exports) and the
// manifest validator share one definition.

import type { AccessRule, AccessSetting, CollectionAccess, DataCollection, MemberRule, PartyRule, RoleRule } from "./data-model-types"

const OPEN: CollectionAccess = { read: "public", create: "public", update: "public", delete: "public" }

export const ACCESS_PRESETS: Record<"open" | "shared" | "private", CollectionAccess> = {
  open: OPEN,
  /** Posts, comments, listings: everyone reads, signed-in people create, only the creator changes or deletes. */
  shared: { read: "public", create: "signedIn", update: "owner", delete: "owner" },
  /** A person's own data: only the creator sees or changes it. */
  private: { read: "owner", create: "signedIn", update: "owner", delete: "owner" },
}

const RULES: readonly string[] = ["public", "signedIn", "owner", "none"]
const PRESETS: readonly string[] = ["open", "shared", "private"]

/** The four rules for a collection; one with no setting (or an invalid one) is open. */
export function resolveAccess(setting: AccessSetting | undefined): CollectionAccess {
  if (typeof setting === "string") return ACCESS_PRESETS[setting as keyof typeof ACCESS_PRESETS] ?? OPEN
  return setting ?? OPEN
}

export const isOpenAccess = (a: CollectionAccess) => (Object.values(a) as AccessRule[]).every((r) => r === "public")

/** An AI-written or stored setting reduced to a valid one, or undefined when it isn't (so the collection stays open). */
export function parseAccessSetting(raw: unknown): AccessSetting | undefined {
  if (typeof raw === "string") return PRESETS.includes(raw) ? (raw as AccessSetting) : undefined
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const out: Partial<CollectionAccess> = {}
  for (const k of ["read", "create", "update", "delete"] as const) {
    const rule = parseRule(r[k])
    if (!rule) return undefined
    out[k] = rule
  }
  return out as CollectionAccess
}

function parseRule(raw: unknown): AccessRule | undefined {
  if (typeof raw === "string") return RULES.includes(raw) ? (raw as AccessRule) : undefined
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  if (typeof r.member === "string" && /^[A-Za-z][\w-]*\.[A-Za-z]\w*$/.test(r.member)) return { member: r.member }
  if (typeof r.party === "string" && /^[A-Za-z]\w*$/.test(r.party)) return { party: r.party }
  const names = (Array.isArray(r.role) ? r.role : [r.role]).filter(isRoleName)
  return names.length ? { role: names, ...(r.owner === true ? { owner: true } : {}) } : undefined
}

/** A role's name as rules, pushes and screens write it: camelCase. */
export const isRoleName = (v: unknown): v is string => typeof v === "string" && /^[a-z][A-Za-z0-9]{0,29}$/.test(v)

export const isMemberRule = (rule: AccessRule): rule is MemberRule => typeof rule === "object" && "member" in rule
export const isPartyRule = (rule: AccessRule): rule is PartyRule => typeof rule === "object" && "party" in rule
export const isRoleRule = (rule: AccessRule): rule is RoleRule => typeof rule === "object" && "role" in rule
/** The roles a rule lets in. */
export const ruleRoles = (rule: AccessRule): string[] => (isRoleRule(rule) ? [rule.role].flat() : [])

type Shape = Pick<DataCollection, "name" | "fields" | "access">

/** How a member rule is checked: the caller has a `memberships` record whose `group` field holds this record's `field` ("id" on the group collection itself). */
export type MemberLink = { memberships: string; group: string; field: string }

/** The link a member rule on `collection` resolves to, or why it can't, in words the AI can act on. */
export function memberLink(rule: MemberRule, action: keyof CollectionAccess, collection: string, all: Shape[]): MemberLink | { problem: string } {
  const [mName, group] = rule.member.split(".")
  const m = all.find((c) => c.name === mName)
  const target = m?.fields.find((f) => f.name === group && f.type === "relation")?.to
  if (!m || !target || !all.some((c) => c.name === target))
    return { problem: `"member" is "${rule.member}"; it must be "<collection>.<relation field>": the collection recording who belongs to what, and its relation to the group.` }
  if (resolveAccess(m.access).create !== "signedIn") return { problem: `People join by adding their own "${mName}" record, so "${mName}" needs "create": "signedIn".` }
  if (action === "create" && (collection === target || collection === mName))
    return { problem: collection === target ? `A new "${target}" has no members yet, so its "create" can't be members-only; use "signedIn".` : `"${mName}" "create" can't be members-only: people join by adding their own.` }
  if (collection === target) return { memberships: mName, group, field: "id" }
  const links = all.find((c) => c.name === collection)?.fields.filter((f) => f.type === "relation" && f.to === target) ?? []
  if (links.length !== 1) return { problem: `"${collection}" needs exactly one relation field pointing at "${target}", so each record's group is known; it has ${links.length}.` }
  return { memberships: mName, group, field: links[0].name }
}

/** How a party rule is checked: the caller created the `parent` record this record's `field` points at. */
export type PartyLink = { parent: string; field: string }

/** The link a party rule on `collection` resolves to, or why it can't, in words the AI can act on. */
export function partyLink(rule: PartyRule, action: keyof CollectionAccess, collection: string, all: Shape[]): PartyLink | { problem: string } {
  if (action === "create") return { problem: `"party" can't decide who creates a record (nobody is its other party yet); use "signedIn".` }
  const parent = all.find((c) => c.name === collection)?.fields.find((f) => f.name === rule.party && f.type === "relation")?.to
  if (!parent || !all.some((c) => c.name === parent)) return { problem: `"party" is "${rule.party}"; it must name a relation field of "${collection}", the record whose owner is the other party.` }
  return { parent, field: rule.party }
}

/** A rule as words, for the Publish dialog's access table. */
export function describeRule(rule: AccessRule): string {
  if (isMemberRule(rule)) return `members (${rule.member})`
  if (isPartyRule(rule)) return `creator or ${rule.party}'s owner`
  return isRoleRule(rule) ? `${rule.owner ? "creator or " : ""}role ${ruleRoles(rule).join(" or ")}` : rule
}

const ACTIONS = ["read", "create", "update", "delete"] as const

/** Every collection's rules, one line each, for the AI; empty when none has any. */
export function describeAccess(collections: Shape[]): string {
  if (!collections.some((c) => c.access)) return ""
  return collections.map((c) => `- "${c.name}": ${ACTIONS.map((a) => `${a}: ${describeRule(resolveAccess(c.access)[a])}`).join(", ")}`).join("\n")
}

/** How many people a rule lets in, fewest first. Members, parties and roles are different people, so moving between them counts as opening up. */
const reachOf = (rule: AccessRule): number => (typeof rule === "object" ? 2 : { none: 0, owner: 1, signedIn: 3, public: 4 }[rule])
const sameRule = (a: AccessRule, b: AccessRule) => describeRule(a) === describeRule(b)

const VERBS = { read: "see", create: "add", update: "change", delete: "delete" } as const

function peopleOf(rule: AccessRule): string {
  if (isPartyRule(rule)) return `the person who added them, and the owner of the ${rule.party}`
  if (isMemberRule(rule)) return "members of the group"
  if (isRoleRule(rule)) return `${rule.owner ? "the person who added them, and " : ""}people with the role ${ruleRoles(rule).join(" or ")}`
  return { none: "nobody", owner: "only the person who added them", signedIn: "everyone who is signed in", public: "anyone, even without signing in" }[rule]
}

/** What a change of rules newly allows, one line each in words for the app's creator; empty when nobody gains anything. A new collection has no records to protect yet. */
export function openedAccess(before: (Shape & { label: string })[], after: Shape[]): string[] {
  return before.flatMap((c) => {
    const next = after.find((x) => x.name === c.name)
    if (!next) return []
    // Whoever creates a record owns it, so "owner" on create already means everyone who is signed in.
    const rules = (s: Shape) => { const r = resolveAccess(s.access); return r.create === "owner" ? { ...r, create: "signedIn" as const } : r }
    const [was, now] = [rules(c), rules(next)]
    return ACTIONS.filter((a) => !sameRule(was[a], now[a]) && reachOf(now[a]) >= reachOf(was[a])).map(
      (a) => `Who can ${VERBS[a]} ${c.label.toLowerCase()}: now ${peopleOf(was[a])}. After this, ${peopleOf(now[a])}.`
    )
  })
}

/** Why an object rule (members, party, role) doesn't resolve, if it doesn't. */
export function ruleProblem(rule: AccessRule, action: keyof CollectionAccess, collection: string, all: Shape[]): string | undefined {
  // On create everyone is the owner of what they add, so "owner" would let everyone in.
  if (isRoleRule(rule)) return action === "create" && rule.owner ? `"create" of "${collection}" has "owner": true, which lets in everyone who is signed in. Leave "owner" out, or use "signedIn".` : undefined
  const link = isMemberRule(rule) ? memberLink(rule, action, collection, all) : isPartyRule(rule) ? partyLink(rule, action, collection, all) : null
  return link && "problem" in link ? link.problem : undefined
}

/** An AI-written members or party rule that doesn't resolve becomes "owner": the closest rule that still works and exposes nothing. A role rule keeps its roles alone. */
export function settleRules<T extends Shape>(all: T[]): T[] {
  return all.map((c) => {
    if (!c.access || typeof c.access === "string") return c
    const access = { ...c.access }
    for (const k of ["read", "create", "update", "delete"] as const) {
      const rule = access[k]
      if (ruleProblem(rule, k, c.name, all)) access[k] = isRoleRule(rule) ? { role: rule.role } : "owner"
    }
    return { ...c, access }
  })
}

const ANSWERED = /accept|approv|declin|reject/i

/**
 * A request someone else has to answer (its status has accepted, declined...) that only its sender may change: the
 * database then refuses the answer without an error, and "Accept" does nothing. The AI is told to write { party } for
 * these and doesn't always, so the owner of what the request is about is let in here. Only when that is one record,
 * belonging to a person, so nobody else gains anything.
 */
export function answerableRequests<T extends Shape>(all: T[]): T[] {
  return all.map((c) => {
    const access = resolveAccess(c.access)
    if (!c.access || access.update !== "owner" || !c.fields.some((f) => f.options?.some((o) => ANSWERED.test(o)))) return c
    const about = c.fields.filter((f) => f.type === "relation" && f.to !== c.name && all.some((p) => p.name === f.to && p.access && resolveAccess(p.access).update === "owner"))
    if (about.length !== 1) return c
    const party = { party: about[0].name }
    return { ...c, access: { ...access, read: access.read === "owner" ? party : access.read, update: party } }
  })
}

/**
 * The field tying a collection's records to a group under its members-only rules, if any. It can't change after
 * creation, or a record could be moved into a group its author isn't a member of.
 */
export function groupField(c: Shape, all: Shape[]): string | undefined {
  if (!c.access || typeof c.access === "string") return undefined
  for (const k of ["read", "create", "update", "delete"] as const) {
    const rule = c.access[k]
    const link = isMemberRule(rule) ? memberLink(rule, k, c.name, all) : null
    if (link && !("problem" in link) && link.field !== "id") return link.field
  }
  return undefined
}
