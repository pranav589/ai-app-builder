// The app's data contract: the collections every screen reads and writes,
// with seed records so a fresh preview already looks lived-in. Screens bind
// to these names declaratively; the backend (local storage, or the
// provider the creator connected) stores them. Shared by the server and the browser.

import pluralize from "pluralize"

import { isImageLibraryCategory } from "@app/shared/image-library/categories"

import { answerableRequests, parseAccessSetting, settleRules } from "./access"
import { asList, asLocation, holdsDate, withZone } from "./field-values"
import { settleLive } from "./live-rule"
import { parseRoomRule, settleRooms } from "./room-rule"
import { parseNotifyRules } from "./notify-rule"
import { parseReminderRule } from "./reminder-rule"
import { parsePaymentRule } from "./payment-rule"
import { parseScheduleRules } from "./schedule-rule"
import { parseRoles, withNamedRoles } from "./roles"

import type { DataCollection, DataField, DataModel, DerivedField, FieldType, NotifyRule, OnDelete, PaymentRule, ReminderRule, ScheduleRule } from "./data-model-types"

export type { DataCollection, DataField, DataModel, DerivedField, FieldType, OnDelete, ReminderRule }

export const FIELD_TYPES = ["string", "text", "number", "boolean", "date", "datetime", "image", "enum", "relation", "list", "json", "location"] as const satisfies readonly FieldType[]
const ON_DELETE: OnDelete[] = ["cascade", "setNull", "restrict"]
/** Names the server owns on every record, so a field can't use them. */
const SYSTEM_FIELDS = ["id", "ownerId", "createdAt", "updatedAt"]
const MAX_DERIVED = 4
const ident = (s: unknown) =>
  typeof s === "string"
    ? s
        .trim()
        .replace(/[^A-Za-z0-9_-]+/g, "_")
        .replace(/^[^A-Za-z]+/, "")
        .slice(0, 40)
    : ""

let counter = 0
export const newRecordId = () => `r${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

export function emptyDataModel(hash = ""): DataModel {
  return { collections: [], settings: {}, user: { name: "Alex Morgan", email: "alex@example.com" }, hash }
}

/** A collection's seed records from the AI: objects only, at most 20, each with an id. */
// Every record type promises createdAt, but the model is told never to write it, so seeds get one here:
// a few hours apart, newest first, so "2h ago" labels and date sorts look real.
const SEED_SPACING_MS = 5 * 60 * 60 * 1000

function normalizeSeed(name: string, raw: unknown): Record<string, unknown>[] {
  const now = Date.now()
  return (Array.isArray(raw) ? raw : [])
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r))
    .slice(0, 20)
    .map((r, i) => ({
      ...r,
      id: typeof r.id === "string" && r.id ? r.id.slice(0, 40) : `${name}-${i + 1}`,
      createdAt: typeof r.createdAt === "string" && !Number.isNaN(Date.parse(r.createdAt)) ? r.createdAt : new Date(now - (i + 1) * SEED_SPACING_MS).toISOString(),
    }))
}

/** The seed records an AI answer holds, by collection name (only collections it gave at least one record). */
export function seedsOf(raw: unknown): Map<string, Record<string, unknown>[]> {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { collections?: unknown }).collections) ? (raw as { collections: unknown[] }).collections : []
  const seeds = new Map<string, Record<string, unknown>[]>()
  for (const c of list) {
    if (!c || typeof c !== "object") continue
    const name = ident((c as Record<string, unknown>).name)
    const seed = name ? normalizeSeed(name, (c as Record<string, unknown>).seed) : []
    if (name && seed.length) seeds.set(name, seed)
  }
  return seeds
}

/**
 * Fills in seed records written by a separate call ({ collections: [{ name, seed }] })
 * for collections the model already has. A collection the reply leaves out,
 * or gives no usable records, keeps the seed it had.
 */
export function withSeeds(model: DataModel, raw: unknown): DataModel {
  const seeds = seedsOf(raw)
  return { ...model, collections: repairRelations(model.collections.map((c) => (seeds.has(c.name) ? { ...c, seed: seeds.get(c.name)! } : c))) }
}

/**
 * Makes a model's relations, unique sets, derived fields, notify, schedule and payment rules consistent, quietly dropping what can't be:
 * a relation to a missing collection becomes a plain string (one to its own collection, or one that closes a cycle, is fine),
 * a seed value pointing at a record the parent's seed doesn't have is cleared, and a unique set or derived
 * field that names something missing is removed. The AI's output is never trusted to be consistent.
 */
export function repairRelations(input: DataCollection[]): DataCollection[] {
  const names = new Set(input.map((c) => c.name))
  const toString = (f: DataField): DataField => ({ name: f.name, type: "string", label: f.label })
  const cols = input.map((c) => ({
    ...c,
    fields: c.fields.map((f) => (f.type === "relation" && (!f.to || !names.has(f.to)) ? toString(f) : f)),
  }))

  const ids = new Map(cols.map((c) => [c.name, new Set(c.seed.map((r) => String(r.id)))]))
  return cols.map((c) => {
    const relations = c.fields.filter((f) => f.type === "relation")
    const shaped = c.fields.filter((f) => f.type === "list" || f.type === "location" || holdsDate(f.type))
    const fieldNames = new Set(c.fields.map((f) => f.name))
    const seed =
      relations.length || shaped.length
        ? c.seed.map((r) => {
            const row = { ...r }
            for (const f of relations) if (row[f.name] !== undefined && !ids.get(f.to!)?.has(String(row[f.name]))) row[f.name] = null
            for (const f of shaped) if (row[f.name] !== undefined) row[f.name] = f.type === "list" ? asList(row[f.name]) : f.type === "location" ? asLocation(row[f.name]) : withZone(row[f.name])
            return row
          })
        : c.seed
    const unique = (c.unique ?? [])
      .filter((set) => Array.isArray(set) && set.length > 0 && set.length <= 3 && set.every((n) => typeof n === "string" && (n === "ownerId" || fieldNames.has(n))))
      .slice(0, 4)
    const derived = Object.fromEntries(
      Object.entries(c.derived ?? {})
        // The name ends up quoted in SQL as a column alias, so it must be a plain identifier.
        .filter(([name, d]) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) && !fieldNames.has(name) && !SYSTEM_FIELDS.includes(name) && validDerived(cols, c.name, d))
        .slice(0, MAX_DERIVED)
    )
    const notify = parseNotifyRules(c.notify, c, cols)
    const schedule = parseScheduleRules(c.schedule, c, cols)
    const payment = parsePaymentRule(c.payment, c, cols)
    const { unique: _u, derived: _d, notify: _n, schedule: _s, payment: _p, ...rest } = c
    return { ...rest, seed, ...(unique.length ? { unique } : {}), ...(Object.keys(derived).length ? { derived } : {}), ...(notify.length ? { notify } : {}), ...(schedule.length ? { schedule } : {}), ...(payment ? { payment } : {}) }
  })
}

/** `"<collection>.<field>"`: the relation field in another collection that a derived field counts or checks. */
export function derivedSource(d: DerivedField): string {
  return "count" in d ? d.count : d.exists
}

/** Collections whose records embed or count this one, so a change here has to refetch them too. */
export const dependents = (c: DataCollection, data: DataModel) =>
  data.collections.filter(
    (d) => d.name !== c.name && (d.fields.some((f) => f.type === "relation" && f.to === c.name) || Object.values(d.derived ?? {}).some((x) => derivedSource(x).split(".")[0] === c.name))
  )

function validDerived(cols: DataCollection[], owner: string, d: unknown): d is DerivedField {
  if (!d || typeof d !== "object") return false
  const x = d as Record<string, unknown>
  const ref = typeof x.count === "string" ? x.count : typeof x.exists === "string" && x.by === "owner" ? x.exists : ""
  const [coll, field] = ref.split(".")
  const f = cols.find((c) => c.name === coll)?.fields.find((fl) => fl.name === field)
  return !!f && f.type === "relation" && f.to === owner
}

/** A short stable hash of the parts of a model that decide a backend's tables (fields, relations, unique sets), so a change to any of them, and nothing else, triggers a schema sync. */
export function modelSchemaHash(m: DataModel): string {
  const structure = m.collections.map((c) => [c.name, c.fields.map((f) => [f.name, f.type, f.to ?? "", f.onDelete ?? ""]), c.unique ?? []])
  // The marker changes when the tables themselves must change for an unchanged model, so connected apps sync once more.
  const text = JSON.stringify(["rls", structure])
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, "0")
}

/** Validates the AI's data model, dropping anything malformed. */
export function normalizeDataModel(raw: unknown, hash: string): DataModel {
  const m = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const collections: DataCollection[] = []
  const seen = new Set<string>()
  for (const c of Array.isArray(m.collections) ? m.collections.slice(0, 12) : []) {
    if (!c || typeof c !== "object") continue
    const col = c as Record<string, unknown>
    const name = ident(col.name)
    if (!name || seen.has(name)) continue
    seen.add(name)
    const fields: DataField[] = (Array.isArray(col.fields) ? col.fields : [])
      .map((f): DataField | null => {
        const ff = (f ?? {}) as Record<string, unknown>
        const fname = ident(ff.name)
        if (!fname || SYSTEM_FIELDS.includes(fname)) return null
        const type = FIELD_TYPES.includes(ff.type as FieldType) ? (ff.type as FieldType) : "string"
        return {
          name: fname,
          type,
          label: typeof ff.label === "string" ? ff.label.slice(0, 40) : undefined,
          options: Array.isArray(ff.options) ? ff.options.filter((o): o is string => typeof o === "string").slice(0, 12) : undefined,
          ...(type === "relation" ? { to: ident(ff.to), ...(ON_DELETE.includes(ff.onDelete as OnDelete) ? { onDelete: ff.onDelete as OnDelete } : {}) } : {}),
        }
      })
      .filter((f): f is DataField => !!f)
      .slice(0, 16)
    const seed = normalizeSeed(name, col.seed)
    const category = isImageLibraryCategory(col.category) ? col.category : undefined
    const access = parseAccessSetting(col.access)
    const reminder = parseReminderRule(col.reminder, fields)
    const room = parseRoomRule(col.room)
    collections.push({
      name,
      label: typeof col.label === "string" ? col.label.slice(0, 40) : name,
      fields,
      seed,
      ...(category ? { category } : {}),
      ...(access ? { access } : {}),
      ...(reminder ? { reminder } : {}),
      ...(Array.isArray(col.notify) ? { notify: col.notify as NotifyRule[] } : {}),
      ...(Array.isArray(col.schedule) ? { schedule: col.schedule as ScheduleRule[] } : {}),
      ...(col.payment && typeof col.payment === "object" ? { payment: col.payment as PaymentRule } : {}),
      ...(col.live === true ? { live: true as const } : {}),
      ...(room ? { room } : {}),
      ...(Array.isArray(col.unique) ? { unique: col.unique as string[][] } : {}),
      ...(col.derived && typeof col.derived === "object" && !Array.isArray(col.derived) ? { derived: col.derived as Record<string, DerivedField> } : {}),
    })
  }
  const repaired = settleRooms(settleLive(answerableRequests(settleRules(repairRelations(collections)))))
  collections.length = 0
  collections.push(...repaired)
  const settings = m.settings && typeof m.settings === "object" && !Array.isArray(m.settings) ? (m.settings as Record<string, unknown>) : {}
  const u = (m.user && typeof m.user === "object" ? m.user : {}) as Record<string, unknown>
  const fallback = emptyDataModel(hash).user
  const roles = withNamedRoles(parseRoles(m.roles), collections)
  return {
    collections,
    ...(roles ? { roles } : {}),
    settings,
    user: {
      name: typeof u.name === "string" && u.name.trim() ? u.name.trim().slice(0, 60) : fallback.name,
      email: typeof u.email === "string" && u.email.includes("@") ? u.email.slice(0, 80) : fallback.email,
    },
    hash,
  }
}

const FIELD_TS_TYPE: Record<FieldType, string> = {
  string: "string",
  text: "string",
  number: "number",
  boolean: "boolean",
  date: "string",
  datetime: "string",
  image: "string",
  enum: "string",
  relation: "string",
  list: "string[]",
  json: "Json",
  location: "GeoPoint | null",
}

const pascalCase = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("") || "Record"

/**
 * "expenses" -> "expense", "categories" -> "category", "people" -> "person". A library that knows English's irregular
 * and uncountable nouns: suffix rules alone turn "expenses" into "expens", and an "expense-detail" screen then no
 * longer matches its collection.
 */
export const singular = (word: string) => pluralize.singular(word)

/** "habit_logs" -> "HabitLogs": the plural form the app's `use<Name>` hook and store are named with. */
export const collectionPascalName = pascalCase

/** The TypeScript type name a collection's records are given in the generated @/data/types module. */
export const collectionTypeName = (collectionName: string) => pascalCase(singular(collectionName))

// The type name apps written before 2026-12-28 were given ("Expen" for "expenses", "Clas" for "classes"), when the
// singular came from suffix rules. Their screens import it, so it stays an alias of the right name.
const legacyTypeName = (collectionName: string) =>
  pascalCase(collectionName.replace(/(ies)$/i, "y").replace(/(ses|xes|ches|shes)$/i, (m) => m.slice(0, -2)).replace(/s$/i, ""))

const fieldTsType = (f: DataField) => (f.type === "enum" && f.options?.length ? f.options.map((o) => JSON.stringify(o)).join(" | ") : FIELD_TS_TYPE[f.type])

/**
 * `data/types.ts`: one record type per collection, plus a `Collections` map
 * the typed `useCollection`/`useRecord` overloads key off of. Generated
 * deterministically so the same data model always produces the same file;
 * regenerated whenever the model changes (same cadence as data/seed.json).
 */
export function generateDataTypes(m: DataModel): string {
  if (!m.collections.length) {
    return `// Generated from the app's data model (lib/app-runtime/data-model.ts). Do not edit: it is
// rewritten whenever the data model changes.

/** No data collections yet. */
export type Collections = Record<string, never>
`
  }
  const types = m.collections
    .map((c) => {
      const name = collectionTypeName(c.name)
      // A link to its own kind is empty on the records at the top of the tree (a comment that isn't a reply).
      // So is a payment rule's paid field until the payment goes through.
      const paid = c.payment?.paid
      const fields = c.fields
        .map((f) => ((f.type === "relation" && f.to === c.name) || f.name === paid ? `  ${f.name}?: string | null` : `  ${f.name}: ${fieldTsType(f)}`))
        .join("\n")
      const computed = Object.entries(c.derived ?? {}).map(([n, d]) => `  readonly ${n}?: ${"count" in d ? "number" : "boolean"}`)
      // A query with `expand: ["author"]` embeds the parent record under "author_".
      const expanded = c.fields.filter((f) => f.type === "relation" && f.to).map((f) => `  readonly ${f.name}_?: ${collectionTypeName(f.to!)} | null`)
      const extra = [...computed, ...expanded].join("\n")
      // What a create takes: the declared fields only. The server (or the local store) fills in the rest, the paid field
      // included: only the payment function may set it, and the database refuses it from the app.
      const omitted = ["id", "ownerId", "createdAt", "updatedAt", ...(paid ? [paid] : []), ...Object.keys(c.derived ?? {}), ...c.fields.filter((f) => f.type === "relation" && f.to).map((f) => `${f.name}_`)]
      // A photo is filled in after the record is saved (seed images, an upload), never by the code that creates it.
      const images = c.fields.filter((f) => f.type === "image").map((f) => JSON.stringify(f.name))
      const input = `Omit<${name}, ${[...omitted.map((k) => JSON.stringify(k)), ...images].join(" | ")}>${images.length ? ` & Partial<Pick<${name}, ${images.join(" | ")}>>` : ""}`
      // An update clears a field with null: undefined never reaches a server (JSON drops it), so it would change nothing.
      return `export type ${name} = {\n  id: string\n${fields}${extra ? `\n${extra}` : ""}\n  ownerId?: string | null\n  createdAt: string\n  updatedAt?: string\n}\n\nexport type ${name}Input = ${input}\n\nexport type ${name}Patch = { [K in keyof ${name}Input]?: ${name}Input[K] | null }`
    })
    .join("\n\n")
  const names = new Set(m.collections.map((c) => collectionTypeName(c.name)))
  const aliases = m.collections
    .map((c) => ({ was: legacyTypeName(c.name), name: collectionTypeName(c.name) }))
    .filter(({ was }) => !names.has(was))
    .map(({ was, name }) => `/** @deprecated The old name of ${name}. */\nexport type ${was} = ${name}\nexport type ${was}Input = ${name}Input\nexport type ${was}Patch = ${name}Patch`)
  const map = m.collections.map((c) => `  ${JSON.stringify(c.name)}: ${collectionTypeName(c.name)}`).join("\n")
  const used = new Set(m.collections.flatMap((c) => c.fields.map((f) => f.type)))
  const helpers = [
    ...(used.has("json") ? ["/** Any JSON value: narrow it before reading it. */\nexport type Json = string | number | boolean | null | Json[] | { [key: string]: Json }"] : []),
    ...(used.has("location") ? ["/** A point on the map. */\nexport type GeoPoint = { lat: number; lng: number }"] : []),
  ]
  return `// Generated from the app's data model (lib/app-runtime/data-model.ts). Do not edit: it is
// rewritten whenever the data model changes.

${helpers.map((h) => `${h}\n\n`).join("")}${types}
${aliases.map((a) => `\n${a}\n`).join("")}
/** Maps a collection name to its record type, for typing a Zustand store's state or a query result. */
export type Collections = {
${map}
}
`
}

/** A compact description of the model for the screen designer prompt. */
export function describeDataModel(m: DataModel) {
  if (!m.collections.length) return "No data collections (this app shows static content only)."
  return m.collections
    .map((c) => {
      const fields = c.fields.map((f) => `${f.name}:${f.type}${f.options?.length ? `(${f.options.join("|")})` : f.to ? `(${f.to})` : ""}`).join(", ")
      const derived = Object.keys(c.derived ?? {}).join(", ")
      const sample = c.seed[0] ? JSON.stringify(c.seed[0]).slice(0, 260) : "{}"
      return `- "${c.name}" (${c.label}, ${c.seed.length} seed records). Fields: id, ${fields}, createdAt${derived ? `. Computed (read-only): ${derived}` : ""}${c.reminder ? `. Reminders: scheduled by the app itself from ${JSON.stringify(c.reminder)}` : ""}${c.live ? ". Live: other people's changes show by themselves" : ""}${c.room ? ". Has a room (see ROOMS)" : ""}. Example: ${sample}`
    })
    .join("\n")
}
