// What an app has stored, read from the preview's in-memory backend: a connected app's collections, and everything a
// local app keeps on the phone (the AsyncStorage shim writes there too). User flows compare it before and after an
// action, so "was it saved?" is answered by the data and not by what a screen says.

import type { Snapshot } from "./gates/render-host"

/** The parts of a stored value, with a store's JSON text opened up. */
function parts(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string" && /^\s*[[{]/.test(value)) {
    try {
      return parts(JSON.parse(value), out)
    } catch {
      // Ordinary text that starts with a bracket.
    }
  }
  if (Array.isArray(value)) for (const v of value) parts(v, out)
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) parts(v, (out.push(`${k}:`), out))
  else out.push(String(value))
  return out
}

/** `key` changes with any stored change; `values` are the single values in it, to look an entered one up in. */
export type SavedData = { key: string; values: string[] }

export function savedData(snap: Pick<Snapshot, "collections" | "settings">): SavedData {
  const values = parts({ collections: snap.collections, settings: snap.settings })
  return { key: values.join("\u0000"), values }
}

/** Whether `after` holds an entered text or number more often than `before`: sample data may already have the same one. */
export function newlyHolds(before: SavedData, after: SavedData, entered: string): boolean {
  const text = entered.trim().toLowerCase()
  const number = text !== "" && Number.isFinite(Number(text)) ? Number(text) : null
  const count = (d: SavedData) => d.values.filter((v) => (number !== null ? v.trim() !== "" && Number(v) === number : v.toLowerCase().includes(text))).length
  return count(after) > count(before)
}
