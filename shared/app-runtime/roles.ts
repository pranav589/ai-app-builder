// The kinds of people an app has (cook, teacher, guard), named by the planner for that app: nothing here knows any of
// them. What a role may do is written in access rules, pushes and screens; this is who may have it and how they get it.

import { isRoleName, resolveAccess, ruleRoles } from "./access"
import type { AccessRule, AppRole, DataCollection, DataModel } from "./data-model-types"

export const MAX_ROLES = 6
const ROLE_RECIPIENT = "role:"

/** The role in a push's "to" ("role:cook"), if it names one. */
export const recipientRole = (to: string): string | undefined => {
  const name = to.startsWith(ROLE_RECIPIENT) ? to.slice(ROLE_RECIPIENT.length) : ""
  return isRoleName(name) ? name : undefined
}

type Roles = Record<string, AppRole>
type Collection = Pick<DataCollection, "name" | "access" | "notify" | "schedule">

const rulesOf = (c: Pick<DataCollection, "access">): AccessRule[] => Object.values(resolveAccess(c.access))

/** Every role a collection's access rules and pushes name. */
export function rolesNamed(c: Collection): string[] {
  const told = [...(c.notify ?? []), ...(c.schedule ?? []).flatMap((rule) => rule.notify ?? [])].flatMap((m) => m.to.flatMap((to) => recipientRole(to) ?? []))
  return [...new Set([...rulesOf(c).flatMap(ruleRoles), ...told])]
}

/** Why the roles can't work as written, in words the AI can act on, with the role each is about; empty when they can. */
export function roleProblems(roles: Roles): { role: string; problem: string }[] {
  const names = Object.keys(roles)
  const out = names.length > MAX_ROLES ? [{ role: names[MAX_ROLES], problem: `An app has at most ${MAX_ROLES} roles, not ${names.length}.` }] : []
  for (const [role, { grantedBy = [] }] of Object.entries(roles)) {
    if (!isRoleName(role)) out.push({ role, problem: `"${role}" can't be a role's name: use camelCase letters and digits, e.g. "cook".` })
    for (const giver of grantedBy) {
      if (!roles[giver]) out.push({ role, problem: `"grantedBy" names "${giver}", which is not a role. Roles: ${names.join(", ")}.` })
      // Or anyone could take the giving role first, then hand themselves this one.
      else if (roles[giver].join === "self") out.push({ role, problem: `"grantedBy" names "${giver}", a role anyone may take ("join": "self"), so anyone could give themselves "${role}". Name only "given" roles.` })
    }
  }
  return out
}

/** A plan's list of roles as the data model and manifest keep them. */
export const rolesById = (list: ({ id: string } & AppRole)[] | undefined): Roles | undefined => parseRoles(Object.fromEntries((list ?? []).map(({ id, ...role }) => [id, role])))

/** "parkingGuard" -> "Parking guard", for a role nobody wrote a label for. */
const labelOf = (role: string) => {
  const words = role.replace(/([A-Z])/g, " $1").toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** AI-written or imported roles reduced to what works; undefined when none do. */
export function parseRoles(raw: unknown): Roles | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const written = Object.entries(raw as Record<string, unknown>)
    .flatMap(([name, value]): [string, Record<string, unknown>][] => (isRoleName(name) && value && typeof value === "object" ? [[name, value as Record<string, unknown>]] : []))
    .slice(0, MAX_ROLES)
  const given = new Set(written.filter(([, r]) => r.join !== "self").map(([name]) => name))
  const roles = written.map(([name, r]): [string, AppRole] => {
    const grantedBy = Array.isArray(r.grantedBy) ? [...new Set(r.grantedBy.filter((giver): giver is string => given.has(giver)))] : []
    return [name, { label: typeof r.label === "string" && r.label.trim() ? r.label.trim().slice(0, 30) : labelOf(name), join: given.has(name) ? "given" : "self", ...(grantedBy.length ? { grantedBy } : {}) }]
  })
  return roles.length ? Object.fromEntries(roles) : undefined
}

/**
 * The roles with those the collections name but nobody declared, as ones the creator gives: a rule about a role that
 * doesn't exist would lock everyone out with no way in, and letting people take it themselves would open what it guards.
 */
export function withNamedRoles(roles: Roles | undefined, collections: Collection[]): Roles | undefined {
  const missing = [...new Set(collections.flatMap(rolesNamed))].filter((name) => !roles?.[name])
  if (!missing.length) return roles
  return { ...roles, ...Object.fromEntries(missing.map((name) => [name, { label: labelOf(name), join: "given" as const }])) }
}

/** How someone gets a role, in words. */
export function describeJoining(role: AppRole, roles: Roles): string {
  if (role.join === "self") return "anyone can choose it in the app"
  const givers = (role.grantedBy ?? []).flatMap((name) => roles[name]?.label ?? [])
  return `given by you${givers.length ? `, or in the app by a ${givers.join(" or ").toLowerCase()}` : ""}`
}

/** What a change to the roles newly allows, one line each for the app's creator; empty when nobody gains anything. Rules that change are openedAccess's. */
export function openedRoles(before: DataModel, after: DataModel): string[] {
  const guards = new Set(after.collections.flatMap((c) => rulesOf(c).flatMap(ruleRoles)))
  return Object.entries(after.roles ?? {}).flatMap(([name, role]) => {
    if (!guards.has(name)) return []
    const was = before.roles?.[name]
    if (role.join === "self") return was?.join === "self" ? [] : [`Who can become a ${role.label.toLowerCase()}: anyone who signs in.`]
    const givers = (role.grantedBy ?? []).filter((giver) => was && !was.grantedBy?.includes(giver)).flatMap((giver) => after.roles?.[giver]?.label ?? [])
    return givers.length ? [`Who can make someone a ${role.label.toLowerCase()}: now also a ${givers.join(" or ").toLowerCase()}.`] : []
  })
}
