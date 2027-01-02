// Who gets a push notification when someone else creates or changes a record. Declared per collection in the data
// model and compiled into the app's database (backend/src/services/app-backend/supabase/push-sql.ts), which is the
// only thing that sends: app code can't, or anyone holding the app could message its users.

import { isMemberRule, isPartyRule, isRoleRule, memberLink, resolveAccess, ruleRoles, type MemberLink } from "./access"
import type { AccessRule, DataCollection, DataField, NotifyRule } from "./data-model-types"
import { recipientRole } from "./roles"

export const MAX_NOTIFY = 3
const OWNER = "ownerId"
/** Everyone in the group a record belongs to, for a collection its members read. */
export const MEMBERS = "members"
/** Fields whose value reads well in a sentence. A date doesn't: the database doesn't know the reader's time zone. */
const TEXT_TYPES = ["string", "text", "number", "enum"]

type Collection = Pick<DataCollection, "name" | "fields" | "access">

/** Splits "{actor} liked {title}" into its texts and its {names}. */
export const notifyTextParts = (text: string) =>
  text
    .split(/(\{[\w-]+\})/)
    .filter(Boolean)
    .map((part) => (/^\{[\w-]+\}$/.test(part) ? { name: part.slice(1, -1) } : { text: part }))

/** The relation fields "photo.ownerId" goes through (none for "ownerId"); undefined when it doesn't lead to a person. */
export function recipientPath(path: string, from: Collection, all: Collection[]): DataField[] | undefined {
  const names = path.split(".")
  if (names.pop() !== OWNER || names.length > 2) return undefined
  const steps: DataField[] = []
  let at: Collection | undefined = from
  for (const name of names) {
    const field: DataField | undefined = at?.fields.find((f) => f.name === name)
    if (field?.type !== "relation" || !field.to) return undefined
    steps.push(field)
    at = all.find((c) => c.name === field.to)
  }
  return at ? steps : undefined
}

/** Where the members "members" stands for are recorded; undefined when the collection isn't read by a group's members. */
export function membersLink(c: Collection, all: Collection[]): MemberLink | undefined {
  const { read } = resolveAccess(c.access)
  const link = isMemberRule(read) ? memberLink(read, "read", c.name, all) : undefined
  return link && !("problem" in link) ? link : undefined
}

function whenProblems({ when, to }: NotifyRule, c: Collection): string[] {
  if (!when) return []
  const out: string[] = []
  const field = c.fields.find((f) => f.name === when.field)
  if (when.field !== undefined && !field) out.push(`"when.field" names "${when.field}", which is not a field of "${c.name}".`)
  if (when.becomes !== undefined && when.field === undefined) out.push(`"when.becomes" needs "when.field": the field that gets that value.`)
  if (field && when.becomes !== undefined) {
    const wanted = field.type === "boolean" || field.type === "number" ? field.type : "string"
    if (typeof when.becomes !== wanted) out.push(`"when.becomes" must be a ${wanted}, as "${field.name}" is a ${field.type} field.`)
    else if (field.type === "enum" && field.options?.length && !field.options.includes(String(when.becomes))) out.push(`"when.becomes" is "${when.becomes}", but "${field.name}" is one of: ${field.options.join(", ")}.`)
  }
  if (when.mutual && (to.length !== 1 || !to[0].includes("."))) out.push(`"when.mutual" needs exactly one "to" that goes through a relation, e.g. "profile.ownerId".`)
  return out
}

/** Whether the people a push goes to may read the record it is about. */
function mayRead(rule: AccessRule, to: string): boolean {
  if (rule === "public" || rule === "signedIn") return true
  const role = recipientRole(to)
  if (role) return ruleRoles(rule).includes(role)
  if (to === OWNER) return rule !== "none" && (!isRoleRule(rule) || !!rule.owner)
  return (isMemberRule(rule) && to === MEMBERS) || (isPartyRule(rule) && to === `${rule.party}.${OWNER}`)
}

/** What a push says and where it goes: the part a "notify" rule shares with a schedule's "notify". */
export type PushMessage = Pick<NotifyRule, "to" | "title" | "body" | "opens" | "openId">

/** Why a push can't be sent as written; `actor` says whether {actor} (who did it) exists, which it doesn't on a schedule. */
export function messageProblems(message: PushMessage, c: Collection, all: Collection[], actor: boolean): string[] {
  const out: string[] = []
  // Without accounts no record has an owner, so there is nobody to send to.
  if (!all.some((x) => x.access)) out.push(`Push notifications need an app people sign in to: give the collections "access" rules.`)
  for (const path of message.to) {
    if (path === MEMBERS) {
      if (!membersLink(c, all)) out.push(`"to" has "${MEMBERS}", but "${c.name}" is not read by a group's members. That needs "read": { "member": "<memberships>.<group>" } in its access.`)
    } else if (!recipientRole(path) && !recipientPath(path, c, all)) out.push(`"to" has "${path}". Use "ownerId", a path over one or two relation fields that ends in it, e.g. "photo.ownerId", or "role:<name>" for everyone with a role.`)
  }
  const { read } = resolveAccess(c.access)
  const readable = message.to.every((to) => mayRead(read, to))
  for (const part of notifyTextParts(`${message.title}${message.body ?? ""}`)) {
    if (part.name === undefined || (actor && part.name === "actor")) continue
    const field = c.fields.find((f) => f.name === part.name)
    if (!field) out.push(`The text uses {${part.name}}. Use ${actor ? "{actor} (who did it) or " : ""}a field of "${c.name}".`)
    else if (!TEXT_TYPES.includes(field.type)) out.push(`The text uses {${part.name}}, a ${field.type} field. Only ${TEXT_TYPES.join(", ")} fields can be shown.`)
    else if (!readable) out.push(`The text uses {${part.name}}, but the person notified isn't allowed to read "${c.name}" records.`)
  }
  if (message.openId !== undefined && message.openId !== "id" && c.fields.find((f) => f.name === message.openId)?.type !== "relation") out.push(`"openId" must be "id" or a relation field of "${c.name}"; "${message.openId}" is neither.`)
  return out
}

/** Why a rule can't work, in words the AI can act on; empty when it can. */
export function notifyRuleProblems(rule: NotifyRule, c: Collection, all: Collection[]): string[] {
  const out: string[] = []
  if (rule.on === "create" && rule.to.every((path) => path === OWNER)) out.push(`Whoever creates a record owns it and is never notified of their own action, so "to" must go through a relation.`)
  if (rule.on === "update" && rule.when?.field === undefined) out.push(`An "update" rule needs "when": { "field": ... }, or every edit would notify.`)
  if (rule.on === "create" && rule.when?.field !== undefined && rule.when.becomes === undefined) out.push(`"when.field" on a "create" rule needs "becomes".`)
  out.push(...whenProblems(rule, c), ...messageProblems(rule, c, all, true))
  return out
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/\p{Cc}+/gu, " ").trim().slice(0, max) : undefined)
export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)

function parseWhen(raw: unknown): NotifyRule["when"] {
  if (!isObject(raw)) return undefined
  const field = text(raw.field, 40)
  const { becomes } = raw
  return {
    ...(field ? { field } : {}),
    ...(typeof becomes === "string" || typeof becomes === "boolean" || Number.isFinite(becomes) ? { becomes: becomes as string | boolean | number } : {}),
    ...(raw.mutual === true ? { mutual: true } : {}),
  }
}

/** A push's words, recipients and tap target from raw input; undefined without a title or anyone to tell. */
export function parseMessage(r: Record<string, unknown>): PushMessage | undefined {
  const title = text(r.title, 80)
  const to = (Array.isArray(r.to) ? r.to : []).filter((path): path is string => typeof path === "string").slice(0, 2)
  if (!title || !to.length) return undefined
  const body = text(r.body, 160)
  const opens = text(r.opens, 60)
  const openId = text(r.openId, 40)
  return { to, title, ...(body ? { body } : {}), ...(opens ? { opens } : {}), ...(openId ? { openId } : {}) }
}

/** A collection's rules from the AI or an imported project, keeping only those that are well-formed and can work. */
export function parseNotifyRules(raw: unknown, c: Collection, all: Collection[]): NotifyRule[] {
  return (Array.isArray(raw) ? raw : [])
    .filter(isObject)
    .flatMap((r): NotifyRule[] => {
      const message = parseMessage(r)
      if (!message || (r.on !== "create" && r.on !== "update")) return []
      const when = parseWhen(r.when)
      const { to, title, ...rest } = message
      const rule: NotifyRule = { on: r.on, to, ...(when ? { when } : {}), title, ...rest }
      return notifyRuleProblems(rule, c, all).length ? [] : [rule]
    })
    .slice(0, MAX_NOTIFY)
}

export const whoReads = (path: string) => {
  if (path === MEMBERS) return "everyone in the group"
  const role = recipientRole(path)
  if (role) return `everyone with the role ${role}`
  const via = path.split(".").slice(0, -1)
  return via.length ? `the ${via.join("'s ")}'s owner` : "its owner"
}

/** A rule in plain words for the creator, e.g. When someone adds to likes, the photo's owner gets “Asha liked your photo”. */
export function describeNotifyRule(rule: NotifyRule, collection: string): string {
  const { field, becomes, mutual } = rule.when ?? {}
  const event =
    rule.on === "create"
      ? `When someone adds to ${collection}${field !== undefined ? ` with ${field} ${String(becomes)}` : ""}`
      : `When someone changes ${field ?? "a record"} in ${collection}${becomes !== undefined ? ` to ${String(becomes)}` : ""}`
  const who = rule.to.map(whoReads).join(" and ")
  return `${event}${mutual ? ", and it goes both ways" : ""}, ${who} gets “${rule.title.replaceAll("{actor}", "someone")}”.`
}
