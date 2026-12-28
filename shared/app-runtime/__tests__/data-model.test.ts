import { describe, expect, it } from "vitest"
import { collectionTypeName, emptyDataModel, generateDataTypes, normalizeDataModel, seedsOf, withSeeds } from "@app/shared/app-runtime/data-model"

describe("collectionTypeName", () => {
  it("singularizes and pascal-cases a plural collection name", () => {
    expect(collectionTypeName("habits")).toBe("Habit")
    expect(collectionTypeName("categories")).toBe("Category")
    expect(collectionTypeName("boxes")).toBe("Box")
  })

  it("singularizes words suffix rules get wrong, and leaves uncountable ones alone", () => {
    expect(collectionTypeName("expenses")).toBe("Expense")
    expect(collectionTypeName("movies")).toBe("Movie")
    expect(collectionTypeName("courses")).toBe("Course")
    expect(collectionTypeName("statuses")).toBe("Status")
    expect(collectionTypeName("people")).toBe("Person")
    expect(collectionTypeName("series")).toBe("Series")
  })

  it("keeps the old, suffix-rule name as an alias, so apps written with it still type-check", () => {
    const out = generateDataTypes(normalizeDataModel({ collections: [{ name: "expenses", label: "Expenses", fields: [{ name: "amount", type: "number" }], seed: [] }, { name: "habits", label: "Habits", fields: [], seed: [] }] }, "h"))
    expect(out).toContain("export type Expense = {")
    expect(out).toContain("export type Expen = Expense\nexport type ExpenInput = ExpenseInput\nexport type ExpenPatch = ExpensePatch")
    // Where both agree there is nothing to alias.
    expect(out).not.toContain("export type Habit = Habit")
  })

  it("handles a multi-word kebab/camel name", () => {
    expect(collectionTypeName("journal-entries")).toBe("JournalEntry")
  })
})

describe("generateDataTypes", () => {
  it("emits a placeholder type when there are no collections", () => {
    const out = generateDataTypes(emptyDataModel())
    expect(out).toContain("export type Collections = Record<string, never>")
  })

  it("lets a create leave out photos, which are filled in after the record is saved", () => {
    const model = { ...emptyDataModel(), collections: [{ name: "recipes", label: "Recipes", fields: [{ name: "name", type: "string" as const }, { name: "photo", type: "image" as const }], seed: [] }] }
    const out = generateDataTypes(model)
    expect(out).toContain(`export type RecipeInput = Omit<Recipe, "id" | "ownerId" | "createdAt" | "updatedAt" | "photo"> & Partial<Pick<Recipe, "photo">>`)
    expect(out).toContain("photo: string")
  })

  it("leaves a payment rule's paid field out of a create, and empty until paid", () => {
    // Only the payment function sets it (the database refuses it from the app), so code that creates the record mustn't.
    const fields = [{ name: "seats", type: "number" as const }, { name: "paidAt", type: "datetime" as const }]
    const model = { ...emptyDataModel(), collections: [{ name: "bookings", label: "Bookings", fields, payment: { label: "Seats", price: "screening.price", paid: "paidAt" }, seed: [] }] }
    const out = generateDataTypes(model)
    expect(out).toContain(`export type BookingInput = Omit<Booking, "id" | "ownerId" | "createdAt" | "updatedAt" | "paidAt">`)
    expect(out).toContain("paidAt?: string | null")
  })

  it("emits one record type per collection with id/createdAt/updatedAt plus its fields", () => {
    const model = {
      ...emptyDataModel(),
      collections: [
        {
          name: "habits",
          label: "Habits",
          fields: [
            { name: "title", type: "string" as const },
            { name: "streak", type: "number" as const },
            { name: "archived", type: "boolean" as const },
            { name: "frequency", type: "enum" as const, options: ["daily", "weekly"] },
          ],
          seed: [],
        },
      ],
    }
    const out = generateDataTypes(model)
    expect(out).toContain("export type Habit = {")
    expect(out).toContain("id: string")
    expect(out).toContain("title: string")
    expect(out).toContain("streak: number")
    expect(out).toContain("archived: boolean")
    expect(out).toContain(`frequency: "daily" | "weekly"`)
    expect(out).toContain("createdAt: string")
    expect(out).toContain("updatedAt?: string")
    expect(out).toContain(`"habits": Habit`)
  })

  it("maps every collection into the Collections lookup", () => {
    const model = {
      ...emptyDataModel(),
      collections: [
        { name: "habits", label: "Habits", fields: [], seed: [] },
        { name: "milestones", label: "Milestones", fields: [], seed: [] },
      ],
    }
    const out = generateDataTypes(model)
    expect(out).toContain(`"habits": Habit`)
    expect(out).toContain(`"milestones": Milestone`)
  })
})

describe("normalizeDataModel category field", () => {
  it("keeps a valid IMAGE_LIBRARY_CATEGORIES value", () => {
    const out = normalizeDataModel(
      { collections: [{ name: "products", label: "Products", category: "shoes", fields: [], seed: [] }] },
      "h"
    )
    expect(out.collections[0].category).toBe("shoes")
  })

  it("drops an invalid category value", () => {
    const out = normalizeDataModel(
      { collections: [{ name: "products", label: "Products", category: "sneakers", fields: [], seed: [] }] },
      "h"
    )
    expect(out.collections[0].category).toBeUndefined()
  })

  it("omits category entirely when absent", () => {
    const out = normalizeDataModel({ collections: [{ name: "tags", label: "Tags", fields: [], seed: [] }] }, "h")
    expect(out.collections[0].category).toBeUndefined()
  })
})

describe("withSeeds", () => {
  const schema = normalizeDataModel(
    { collections: [{ name: "habits", fields: [{ name: "title", type: "string" }], seed: [{ id: "h1", title: "Example" }] }, { name: "logs", fields: [], seed: [{ id: "l1" }] }] },
    "h"
  )

  it("replaces the example seed of each collection the reply covers, with ids filled in", () => {
    const next = withSeeds(schema, { collections: [{ name: "habits", seed: [{ title: "Read" }, { id: "h2", title: "Run" }] }] })
    const at = expect.any(String)
    expect(next.collections[0].seed).toEqual([{ id: "habits-1", title: "Read", createdAt: at }, { id: "h2", title: "Run", createdAt: at }])
    expect(next.collections[1].seed).toEqual([{ id: "l1", createdAt: at }])
  })

  it("gives seed records a createdAt, newest first, keeping one the model wrote", () => {
    const next = withSeeds(schema, { collections: [{ name: "habits", seed: [{ title: "a" }, { title: "b" }, { title: "c", createdAt: "2026-01-01T00:00:00.000Z" }] }] })
    const [a, b, c] = next.collections[0].seed.map((r) => String(r.createdAt))
    expect(Date.parse(a)).toBeGreaterThan(Date.parse(b))
    expect(c).toBe("2026-01-01T00:00:00.000Z")
  })

  it("keeps the existing seed when the reply is malformed or empty", () => {
    expect(withSeeds(schema, null)).toEqual(schema)
    expect(withSeeds(schema, { collections: [{ name: "habits", seed: [] }] }).collections[0].seed).toEqual(schema.collections[0].seed)
  })

  it("names only the collections a reply gave records, so only those count as freshly written", () => {
    expect([...seedsOf({ collections: [{ name: "habits", seed: [{ title: "Read" }] }, { name: "logs", seed: [] }, { seed: [{}] }] }).keys()]).toEqual(["habits"])
    expect(seedsOf(null).size).toBe(0)
  })
})
