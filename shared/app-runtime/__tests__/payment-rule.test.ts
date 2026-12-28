import { describe, expect, it } from "vitest"
import type { DataCollection, PaymentRule } from "@app/shared/app-runtime/data-model-types"
import { parsePaymentRule, paymentRuleProblems } from "@app/shared/app-runtime/payment-rule"

const col = (name: string, fields: DataCollection["fields"], access?: DataCollection["access"]): DataCollection => ({ name, label: name, fields, seed: [], ...(access ? { access } : {}) })
const ALL = [
  col("classes", [{ name: "price", type: "number" }, { name: "title", type: "string" }], "shared"),
  col("bookings", [{ name: "class", type: "relation", to: "classes" }, { name: "seats", type: "number" }, { name: "paidAt", type: "datetime" }], "private"),
  col("products", [{ name: "price", type: "number" }], "shared"),
  col("orders", [{ name: "paidAt", type: "datetime" }, { name: "note", type: "string" }], "private"),
  col("orderItems", [{ name: "order", type: "relation", to: "orders" }, { name: "product", type: "relation", to: "products" }, { name: "quantity", type: "number" }], "private"),
  col("open", [{ name: "price", type: "number" }]),
]
const named = (n: string) => ALL.find((c) => c.name === n)!
const problems = (rule: PaymentRule, on = "bookings", all = ALL) => paymentRuleProblems(rule, named(on), all)
const BOOKING: PaymentRule = { label: "Class booking", price: "class.price", quantity: "seats", paid: "paidAt" }
const ORDER: PaymentRule = { label: "Order", items: { collection: "orderItems", price: "product.price", quantity: "quantity" }, paid: "paidAt" }

describe("paymentRuleProblems", () => {
  it("accepts a price through a relation, and an order's lines", () => {
    expect(problems(BOOKING)).toEqual([])
    expect(problems(ORDER, "orders")).toEqual([])
  })

  it("wants a datetime paid field, and exactly one of price and items", () => {
    expect(problems({ ...BOOKING, paid: "seats" })[0]).toMatch(/datetime field/)
    expect(problems({ label: "x", paid: "paidAt" })[0]).toMatch(/exactly one/)
    expect(problems({ ...BOOKING, items: ORDER.items })[0]).toMatch(/exactly one/)
  })

  it("refuses a price the payer could set: on the record itself, or on a collection anyone may change", () => {
    expect(problems({ ...BOOKING, price: "seats" })[0]).toMatch(/<relation>\.<number field>/)
    const withOpen = ALL.map((c) => (c.name === "bookings" ? { ...c, fields: [...c.fields, { name: "item", type: "relation" as const, to: "open" }] } : c))
    expect(paymentRuleProblems({ ...BOOKING, price: "item.price" }, withOpen.find((c) => c.name === "bookings")!, withOpen)[0]).toMatch(/lets anyone change/)
  })

  it("needs records created by a signed-in person", () => {
    const open = ALL.map((c) => (c.name === "bookings" ? { ...c, access: undefined } : c))
    expect(paymentRuleProblems(BOOKING, open.find((c) => c.name === "bookings")!, open)[0]).toMatch(/signed-in/)
  })

  it("checks the lines: their collection, their one relation to the order, their price and quantity", () => {
    expect(problems({ ...ORDER, items: { collection: "nope", price: "product.price" } }, "orders")[0]).toMatch(/not a collection/)
    expect(problems({ ...ORDER, items: { collection: "bookings", price: "class.price" } }, "orders")[0]).toMatch(/relation field pointing at "orders"/)
    expect(problems({ ...ORDER, items: { collection: "orderItems", price: "product.price", quantity: "product" } }, "orders")[0]).toMatch(/not a number field/)
    expect(problems({ ...ORDER, quantity: "note" }, "orders").some((p) => /goes in "items"/.test(p))).toBe(true)
  })
})

describe("parsePaymentRule", () => {
  it("keeps a working rule and drops one that can't work or isn't one", () => {
    expect(parsePaymentRule({ ...BOOKING, extra: 1 }, named("bookings"), ALL)).toEqual(BOOKING)
    expect(parsePaymentRule({ ...BOOKING, price: "seats" }, named("bookings"), ALL)).toBeUndefined()
    expect(parsePaymentRule("pay", named("bookings"), ALL)).toBeUndefined()
  })
})
