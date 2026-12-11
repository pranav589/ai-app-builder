import { describe, expect, it } from "vitest"
import type { DataModel } from "../data-model-types"
import { blankImageDescriptions, isImageDescription } from "../image-fields"

describe("isImageDescription", () => {
  it("recognises the model's '<subject>, <setting>' text", () => {
    expect(isImageDescription("flat white, ceramic cup on a wooden table")).toBe(true)
    expect(isImageDescription("portrait headshot, female")).toBe(true)
  })

  it("leaves real image values and blanks alone", () => {
    for (const v of ["", "  ", "https://ik.imagekit.io/x/a.jpg?tr=w-800,q-80", "file:///data/user/0/a b.jpg", "data:image/png;base64,AAA", "content://media/1", undefined, null, 4]) {
      expect(isImageDescription(v)).toBe(false)
    }
  })
})

const model = (seed: Record<string, unknown>[]): DataModel => ({
  hash: "h",
  settings: {},
  user: { name: "A", email: "a@b.c" },
  collections: [{ name: "drinks", label: "Drinks", fields: [{ name: "title", type: "string" }, { name: "photo", type: "image" }], seed }],
})

describe("blankImageDescriptions", () => {
  it("replaces leftover descriptions with '' and keeps URLs and other text", () => {
    const out = blankImageDescriptions(
      model([
        { id: "1", title: "Flat white", photo: "flat white, ceramic cup" },
        { id: "2", title: "Latte art", photo: "https://ik.imagekit.io/x/a.jpg" },
        { id: "3", title: "Cold brew", photo: "" },
      ])
    )
    expect(out.collections[0].seed.map((r) => r.photo)).toEqual(["", "https://ik.imagekit.io/x/a.jpg", ""])
    expect(out.collections[0].seed[0].title).toBe("Flat white")
  })

  it("returns the same model when there is nothing to blank", () => {
    const m = model([{ id: "1", title: "Flat white", photo: "" }])
    expect(blankImageDescriptions(m)).toBe(m)
  })

  it("never touches a non-image field that happens to hold sentences", () => {
    const m = model([{ id: "1", title: "Flat white, with oat milk", photo: "" }])
    expect(blankImageDescriptions(m).collections[0].seed[0].title).toBe("Flat white, with oat milk")
  })
})
