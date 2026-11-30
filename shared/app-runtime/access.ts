// Access rules for a collection's records (docs/relational-data-design.md §5). Pure, so the op
// dispatcher (backend/src/services/app-backend/app-ops.ts, copied into self-host exports) and the
// manifest validator share one definition.

import type { AccessRule, AccessSetting, CollectionAccess } from "./data-model-types"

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
    if (typeof r[k] !== "string" || !RULES.includes(r[k] as string)) return undefined
    out[k] = r[k] as AccessRule
  }
  return out as CollectionAccess
}
