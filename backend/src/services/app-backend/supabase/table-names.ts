/** The Postgres table a collection lives in. `prefix` is set for apps moved from the proxied layout, whose installed builds still use the old names. */
export function directTableName(collection: string, prefix = "") {
  return `${prefix}${collection.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`
}

export const table = (collection: string, prefix: string) => `public."${directTableName(collection, prefix)}"`

/** Postgres cuts longer names off silently, so a later "if not exists" or "drop" would miss them. */
export const limit = (name: string) => name.slice(0, 63)
