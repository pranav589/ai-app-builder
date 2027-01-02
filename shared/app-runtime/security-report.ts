// What a connected app's access rules expose, shown in the Publish dialog. Advice only, never a block: an open
// collection is sometimes deliberate (a shared board), so the creator decides.

import { describeRule, resolveAccess, ruleRoles } from "./access"
import type { AppRole, DataCollection } from "./data-model-types"

export type SecurityIssue = { id: string; collection: string | null; message: string }

export type CollectionAccessRow = { name: string; read: string; create: string; update: string; delete: string }

export type SecurityReport = { connected: boolean; collections: CollectionAccessRow[]; issues: SecurityIssue[] }

// Field names that hold something a stranger shouldn't be able to list.
const PERSONAL_FIELD = /e-?mail|phone|address|password|token|secret|\bssn\b|birth/i

/** An app is account-based when a collection carries access rules (generation strips them for apps without sign-in). */
const hasAccounts = (collections: DataCollection[]) => collections.some((c) => c.access)

export function securityReport(collections: DataCollection[], connected: boolean, roles: Record<string, AppRole> = {}): SecurityReport {
  if (!connected) return { connected, collections: [], issues: [] }
  const accounts = hasAccounts(collections)
  const issues: SecurityIssue[] = []
  const rows = collections.map((c) => {
    const a = resolveAccess(c.access)
    if (accounts && (a.update === "public" || a.delete === "public")) {
      issues.push({ id: `publicWrite:${c.name}`, collection: c.name, message: `Anyone, even signed out, can ${a.update === "public" ? "edit" : "delete"} records in "${c.label}". Set update and delete to the owner.` })
    }
    const personal = c.fields.find((f) => PERSONAL_FIELD.test(f.name))
    if (a.read === "public" && personal) {
      issues.push({ id: `publicPersonal:${c.name}`, collection: c.name, message: `"${c.label}" is readable by anyone and has a "${personal.name}" field. Make reads owner-only, or remove the field.` })
    }
    if (accounts && a.create === "public") {
      issues.push({ id: `publicCreate:${c.name}`, collection: c.name, message: `Anyone, even signed out, can add records to "${c.label}", which invites spam. Require sign-in to create.` })
    }
    for (const role of new Set([a.update, a.delete].flatMap(ruleRoles))) {
      if (roles[role]?.join === "self") issues.push({ id: `openRole:${c.name}:${role}`, collection: c.name, message: `Anyone can choose to be a "${roles[role].label}" and then change or delete other people's records in "${c.label}". Make it a role you give, or let them do less.` })
    }
    return { name: c.name, read: describeRule(a.read), create: describeRule(a.create), update: describeRule(a.update), delete: describeRule(a.delete) }
  })
  if (!accounts && collections.length) {
    issues.push({ id: "noAccounts", collection: null, message: "The app has no sign-in, so everyone who has it, or takes its public key out of it, shares the same data and can change or delete any of it. Fine for a shared board; add accounts if each person should have their own." })
  }
  return { connected, collections: rows, issues }
}
