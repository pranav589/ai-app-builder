// Paying for a record. Declared per collection in the data model, whichever payment provider runs the checkout
// (shared/payments/providers.ts): the app's backend runs it and keeps the paid field out of the app's reach, and
// lib/payments.ts is what screens call. The amount is always worked out on the server from the
// database, through a relation to a record the payer doesn't control, never from a number the phone sends.

import { resolveAccess } from "./access"
import type { DataCollection, PaymentRule } from "./data-model-types"
import { isObject } from "./notify-rule"

/** The most of one thing in a single payment (tickets, nights, an order line's quantity). */
export const MAX_QUANTITY = 1000

type Collection = Pick<DataCollection, "name" | "fields" | "access">

/** A price path, "<relation>.<number field>", resolved from `c`: the relation and the priced collection and field. */
export function pricePath(path: string, c: Collection, all: Collection[]) {
  const [relation, field, ...rest] = path.split(".")
  const rel = c.fields.find((f) => f.name === relation && f.type === "relation" && f.to)
  const to = rel && all.find((x) => x.name === rel.to)
  const price = to?.fields.find((f) => f.name === field && f.type === "number")
  return !rest.length && rel && to && price ? { relation: rel.name, collection: to.name, field: price.name } : undefined
}

/** The one relation of `items` that points at `to`: how an order's lines are found. */
export const itemsRelation = (items: Collection, to: string) => {
  const rels = items.fields.filter((f) => f.type === "relation" && f.to === to)
  return rels.length === 1 ? rels[0].name : undefined
}

function priceProblems(path: string, c: Collection, all: Collection[], at: string): string[] {
  const p = pricePath(path, c, all)
  if (!p) return [`"${at}" is "${path}". Use "<relation>.<number field>": a relation field of "${c.name}", then a number field of the collection it points at, e.g. "class.price".`]
  // Whoever may change the price could pay what they like.
  const update = resolveAccess(all.find((x) => x.name === p.collection)!.access).update
  if (update === "public" || update === "signedIn") return [`"${p.collection}" lets anyone change its records, so its "${p.field}" can't be a price. Give "${p.collection}" access where only the creator changes records ("shared").`]
  return []
}

function quantityProblems(field: string | undefined, c: Collection, at: string): string[] {
  if (field === undefined || c.fields.some((f) => f.name === field && f.type === "number")) return []
  return [`"${at}" is "${field}", which is not a number field of "${c.name}".`]
}

/** Why a rule can't work, in words the AI can act on; empty when it can. */
export function paymentRuleProblems(rule: PaymentRule, c: Collection, all: Collection[]): string[] {
  const out: string[] = []
  const access = resolveAccess(c.access)
  // The server charges the record's creator, so records must belong to a signed-in person.
  if (access.create === "public" || access.create === "none") out.push(`Records of "${c.name}" are paid for by the person who created them, so only signed-in people may create them: give "${c.name}" access "private" or "shared".`)
  if (!c.fields.some((f) => f.name === rule.paid && f.type === "datetime")) out.push(`"paid" is "${rule.paid}". Add a datetime field to "${c.name}" for when it was paid (e.g. "paidAt") and name it here.`)
  if (!!rule.price === !!rule.items) out.push(`Give exactly one of "price" (this record's own price, through a relation) and "items" (the sum of its lines).`)
  if (rule.price) out.push(...priceProblems(rule.price, c, all, "price"), ...quantityProblems(rule.quantity, c, "quantity"))
  if (rule.items) {
    const items = all.find((x) => x.name === rule.items!.collection)
    if (!items) out.push(`"items.collection" is "${rule.items.collection}", which is not a collection.`)
    else {
      if (!itemsRelation(items, c.name)) out.push(`"${items.name}" needs exactly one relation field pointing at "${c.name}", so its records are the lines of one.`)
      out.push(...priceProblems(rule.items.price, items, all, "items.price"), ...quantityProblems(rule.items.quantity, items, "items.quantity"))
    }
    if (rule.quantity !== undefined) out.push(`"quantity" goes in "items" when the amount is a sum of lines.`)
  }
  return out
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined)

/** A collection's rule from the AI or an imported project, when it is well-formed and can work. */
export function parsePaymentRule(raw: unknown, c: Collection, all: Collection[]): PaymentRule | undefined {
  if (!isObject(raw)) return undefined
  const label = text(raw.label, 60)
  const paid = text(raw.paid, 40)
  const price = text(raw.price, 80)
  const quantity = text(raw.quantity, 40)
  const items = isObject(raw.items) ? { collection: text(raw.items.collection, 40) ?? "", price: text(raw.items.price, 80) ?? "", ...(text(raw.items.quantity, 40) ? { quantity: text(raw.items.quantity, 40) } : {}) } : undefined
  if (!label || !paid) return undefined
  const rule: PaymentRule = { label, paid, ...(price ? { price } : {}), ...(quantity ? { quantity } : {}), ...(items ? { items } : {}) }
  return paymentRuleProblems(rule, c, all).length ? undefined : rule
}
