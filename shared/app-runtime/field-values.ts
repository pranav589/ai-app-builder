// How a field's value is shaped by its type. Imports only types: the exported self-host server copies this file as-is
// beside data.ts (app-backend/self-host-files.ts).

import type { DataField, FieldType } from "./data-model-types"

/** A field holding a point in time (stored, compared and sorted as one), whether it means a day or a moment. */
export const holdsDate = (type: FieldType) => type === "date" || type === "datetime"

/**
 * A time with no timezone ("2026-12-26T19:30:00") is read as the phone's local time in the preview but as UTC by the
 * app's database, so the two would disagree; pinning it to UTC makes every reader see the same moment. Every stored
 * time is UTC. A new app's sample times are written as the creator's clock time and converted from it before they
 * are stored (backend agent/time-zone.ts); this pins one written anywhere else. A bare day is already UTC.
 */
export function withZone(v: unknown): unknown {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? `${v}Z` : v
}

/**
 * What a record saved before `field` was added holds for it: screens read a field as its type says, and a missing text
 * or list crashed them. Null where any value would be made up (a date, a photo, a link, a place).
 */
export function emptyValue({ type, options }: Pick<DataField, "type" | "options">): string | number | boolean | string[] | null {
  if (type === "string" || type === "text") return ""
  if (type === "number") return 0
  if (type === "boolean") return false
  if (type === "list") return []
  if (type === "enum") return options?.[0] ?? ""
  return null
}

/** The empty values of every field that has one, in an order that doesn't depend on how the model was stored. */
export const emptyValues = (fields: DataField[]): Record<string, unknown> =>
  Object.fromEntries(
    fields
      .map((f) => [f.name, emptyValue(f)] as const)
      .filter(([, v]) => v !== null)
      .sort(([a], [b]) => (a < b ? -1 : 1))
  )

/** A "list" value as a list of texts: the AI writes "1,3,5" or one item per line about as often as a real list. */
export function asList(v: unknown): string[] | null {
  if (v === null) return null
  const items = Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined).map(String) : typeof v === "string" ? v.split(/[,\n]/) : []
  return items.map((x) => x.trim().slice(0, 200)).filter(Boolean).slice(0, 50)
}

/** A "location" value as { lat, lng } (also taking latitude/longitude), or null when it isn't a real point. */
export function asLocation(v: unknown): { lat: number; lng: number } | null {
  if (!v || typeof v !== "object") return null
  const o = v as Record<string, unknown>
  const lat = Number(o.lat ?? o.latitude)
  const lng = Number(o.lng ?? o.lon ?? o.longitude)
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null
}
