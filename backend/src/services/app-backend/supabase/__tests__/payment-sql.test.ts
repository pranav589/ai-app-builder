import { PGlite } from "@electric-sql/pglite"
import type { DataCollection, DataModel } from "@app/shared/app-runtime/data-model-types"
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { schemaSql } from "../schema-sql"
import { ALICE, SUPABASE } from "./supabase-database"

// The paid field and a paid record's amount, on a real Postgres: clients reach it as "authenticated", the payment
// function (the service key) as the owner, like postgres here.

const collection = (name: string, fields: DataCollection["fields"], extra: Partial<DataCollection> = {}): DataCollection => ({ name, label: name, fields, seed: [], access: "private", ...extra })
const model = (collections: DataCollection[]): DataModel => ({ collections, settings: {}, user: { name: "A", email: "a@example.com" }, hash: "h" })

const COLLECTIONS = [
  collection("classes", [{ name: "price", type: "number" }], { access: "shared" }),
  collection("bookings", [{ name: "class", type: "relation", to: "classes" }, { name: "seats", type: "number" }, { name: "note", type: "string" }, { name: "paidAt", type: "datetime" }], {
    payment: { label: "Class", price: "class.price", quantity: "seats", paid: "paidAt" },
  }),
  collection("products", [{ name: "price", type: "number" }], { access: "shared" }),
  collection("orders", [{ name: "paidAt", type: "datetime" }], { payment: { label: "Order", items: { collection: "lines", price: "product.price", quantity: "quantity" }, paid: "paidAt" } }),
  collection("lines", [{ name: "order", type: "relation", to: "orders" }, { name: "product", type: "relation", to: "products" }, { name: "quantity", type: "number" }]),
]
const APP = model(COLLECTIONS)

let db: PGlite

async function as(sql: string) {
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub: ALICE })}', false); set role authenticated;`)
  try {
    return (await db.query<Record<string, string>>(sql)).rows
  } finally {
    await db.exec("reset role;")
  }
}
const paid = (table: string, id: string) => db.exec(`update ${table} set "paidAt" = now() where id = '${id}'`)

beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(SUPABASE)
  await db.exec(schemaSql(APP))
  await db.exec(`insert into classes (id, price) values ('c1', 500), ('c2', 900); insert into products (id, price) values ('p1', 120);`)
}, 120_000)

beforeEach(async () => {
  await db.exec("delete from lines; delete from orders; delete from bookings;")
})

describe("the paid field", () => {
  it("is out of a client's reach, but the payment function sets it", async () => {
    await expect(as(`insert into bookings (class, seats, "paidAt") values ('c1', 1, now())`)).rejects.toThrow(/permission denied/)
    const [{ id }] = await as(`insert into bookings (class, seats) values ('c1', 2) returning id`)
    await expect(as(`update bookings set "paidAt" = now() where id = '${id}'`)).rejects.toThrow(/permission denied/)
    await paid("bookings", id)
    expect((await as(`select "paidAt" is not null as paid from bookings where id = '${id}'`))[0].paid).toBe(true)
  })

  it("keeps the payments themselves from clients", async () => {
    await expect(as(`select * from app_payments`)).rejects.toThrow(/permission denied/)
  })
})

describe("a paid booking", () => {
  it("can't change what it costs, but can change the rest; an unpaid one can change anything", async () => {
    const [{ id }] = await as(`insert into bookings (class, seats) values ('c1', 1) returning id`)
    await as(`update bookings set seats = 3, class = 'c2' where id = '${id}'`)
    await paid("bookings", id)
    await expect(as(`update bookings set seats = 5 where id = '${id}'`)).rejects.toThrow(/has been paid for/)
    await expect(as(`update bookings set class = 'c1' where id = '${id}'`)).rejects.toThrow(/has been paid for/)
    await as(`update bookings set note = 'window seat' where id = '${id}'`)
    expect((await as(`select seats, class, note from bookings where id = '${id}'`))[0]).toEqual({ seats: "3", class: "c2", note: "window seat" })
  })
})

describe("a paid order", () => {
  it("keeps its lines: none added, changed or removed", async () => {
    const [{ id }] = await as(`insert into orders default values returning id`)
    const [{ id: line }] = await as(`insert into lines ("order", product, quantity) values ('${id}', 'p1', 1) returning id`)
    await as(`update lines set quantity = 2 where id = '${line}'`)
    await paid("orders", id)
    await expect(as(`insert into lines ("order", product, quantity) values ('${id}', 'p1', 1)`)).rejects.toThrow(/has been paid for/)
    await expect(as(`update lines set quantity = 9 where id = '${line}'`)).rejects.toThrow(/has been paid for/)
    await expect(as(`delete from lines where id = '${line}'`)).rejects.toThrow(/has been paid for/)
    const [{ id: other }] = await as(`insert into orders default values returning id`)
    await as(`insert into lines ("order", product, quantity) values ('${other}', 'p1', 4)`)
  })
})

it("lifts the guards once the rules are gone", async () => {
  const without = model(COLLECTIONS.map(({ payment: _p, ...c }) => c))
  await db.exec(schemaSql(without))
  try {
    const [{ id }] = await as(`insert into bookings (class, seats, "paidAt") values ('c1', 1, now()) returning id`)
    await as(`update bookings set seats = 2 where id = '${id}'`)
    const [{ id: order }] = await as(`insert into orders ("paidAt") values (now()) returning id`)
    await as(`insert into lines ("order", product, quantity) values ('${order}', 'p1', 1)`)
  } finally {
    await db.exec(schemaSql(APP))
  }
})
