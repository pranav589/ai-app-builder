import ts from "typescript"
import { describe, expect, it } from "vitest"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { paymentFunctionSource } from "../payment-function"

const MODEL: DataModel = {
  collections: [
    { name: "classes", label: "Classes", fields: [{ name: "price", type: "number" }], seed: [], access: "shared" },
    { name: "bookings", label: "Bookings", fields: [{ name: "class", type: "relation", to: "classes" }, { name: "seats", type: "number" }, { name: "paidAt", type: "datetime" }], seed: [], access: "private", payment: { label: "Class booking", price: "class.price", quantity: "seats", paid: "paidAt" } },
    { name: "products", label: "Products", fields: [{ name: "price", type: "number" }], seed: [], access: "shared" },
    { name: "orders", label: "Orders", fields: [{ name: "paidAt", type: "datetime" }], seed: [], access: "private", payment: { label: "Order", items: { collection: "orderItems", price: "product.price" }, paid: "paidAt" } },
    { name: "orderItems", label: "Order items", fields: [{ name: "order", type: "relation", to: "orders" }, { name: "product", type: "relation", to: "products" }], seed: [], access: "private" },
  ],
  settings: {},
  user: { name: "A", email: "a@example.com" },
  hash: "h",
}

const payable = (source: string) => JSON.parse(source.slice(source.indexOf("= {", source.indexOf("const PAYABLE")) + 2, source.indexOf("\nconst PAYMENTS")))

describe("paymentFunctionSource", () => {
  it("names the tables and columns each rule reads, and nothing else", () => {
    expect(payable(paymentFunctionSource(MODEL, "", "razorpay"))).toEqual({
      bookings: { table: "bookings", label: "Class booking", paid: "paidAt", price: { relation: "class", table: "classes", field: "price" }, quantity: "seats" },
      orders: { table: "orders", label: "Order", paid: "paidAt", items: { table: "orderitems", relation: "order", price: { relation: "product", table: "products", field: "price" } } },
    })
  })

  it("uses an app's table prefix for its tables and payments", () => {
    const source = paymentFunctionSource(MODEL, "app1_", "razorpay")
    expect(payable(source).bookings.table).toBe("app1_bookings")
    expect(source).toContain('const PAYMENTS = "app_payments_app1_"')
  })

  it("is valid TypeScript", () => {
    const out = ts.transpileModule(paymentFunctionSource(MODEL, "", "razorpay"), { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
    expect(out.diagnostics ?? []).toEqual([])
  })
})
