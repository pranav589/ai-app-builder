import { supabaseClient } from "@/lib/app-backend/supabase/client"
import { dataLayerFiles } from "@/lib/app-project/data-layer"
import { dataFromManifest } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"
import { describe, expect, it } from "vitest"
import { currencySymbol, withCurrency } from "../currency"
import { applyChangeSet } from "../workspace"

describe("withCurrency", () => {
  it("puts amounts in the app's currency, however the code names it", () => {
    expect(currencySymbol("INR")).toBe("₹")
    expect(withCurrency('<Text>{formatMoney(sum(a, b) ?? 0, "USD")}</Text>', "INR")).toBe('<Text>{formatMoney(sum(a, b) ?? 0, "INR")}</Text>')
    expect(withCurrency('const MONEY = "USD"\nformatMoney(1, MONEY)', "INR")).toBe('const MONEY = "INR"\nformatMoney(1, MONEY)')
    expect(withCurrency('export const CURRENCY = "USD" as const', "INR")).toBe('export const CURRENCY = "INR" as const')
    expect(withCurrency('<PriceTag amount={p.price} prefix="$" unit="night" />', "INR")).toBe('<PriceTag amount={p.price} prefix="₹" unit="night" />')
  })

  it("leaves what isn't this app's money alone", () => {
    for (const code of ['formatMoney(total, trip.currency)', '<TextField prefix="$" />', 'track("USD")\nformatMoney(1, "INR")', '<PriceTag amount={2} prefix="from " />']) expect(withCurrency(code, "INR")).toBe(code)
    expect(withCurrency('formatMoney(a, "USD") + formatMoney(b, "EUR")', "INR", "USD")).toBe('formatMoney(a, "INR") + formatMoney(b, "EUR")')
  })
})

const manifest = {
  schemaVersion: 2,
  app: { name: "Cafe", slug: "cafe", currency: "USD" },
  screens: { menu: { title: "Menu", presentation: "stack" } },
  navigation: { tabs: [], initial: "menu" },
  collections: { items: { label: "Items", fields: { name: { type: "string" }, price: { type: "number" } }, seed: [{ id: "i1", name: "Tea", price: 120 }] } },
  allowedPackages: [],
} as unknown as AppManifest
const MENU = 'export default function Menu() { return <Text>{formatMoney(120, "USD")}</Text> }'
const change = (over: object) => ({ summary: "", files: [], manifestPatch: [], ...over }) as unknown as Parameters<typeof applyChangeSet>[1]

describe("an app's currency", () => {
  it("is what a build's screens are written in, while an edit may show another", () => {
    const write = change({ files: [{ path: "app/menu.tsx", op: "write", content: MENU }] })
    expect(applyChangeSet({ files: {}, currency: "INR" }, write).ws?.files["app/menu.tsx"]).toContain('"INR"')
    expect(applyChangeSet({ files: {} }, write).ws?.files["app/menu.tsx"]).toContain('"USD"')
  })

  it("changes on every screen when the manifest's does", () => {
    const { ws, changed } = applyChangeSet({ manifest, files: { "app/menu.tsx": MENU } }, change({ manifestPatch: [{ op: "replace", path: "/app/currency", value: "INR" }] }))
    expect(ws?.files["app/menu.tsx"]).toContain('"INR"')
    expect(changed).toContain("app/menu.tsx")
    const unnamed = { ...manifest, app: { name: "Cafe", slug: "cafe" } }
    expect(applyChangeSet({ manifest: unnamed, files: { "app/menu.tsx": MENU } }, change({ manifestPatch: [{ op: "add", path: "/app/currency", value: "INR" }] })).ws?.files["app/menu.tsx"]).toContain('"INR"')
  })
})

describe("a field added to a collection that is in use", () => {
  const client = supabaseClient("")
  const data = dataFromManifest(undefined, manifest)
  const addTags = change({ manifestPatch: [{ op: "add", path: "/collections/items/fields/tags", value: { type: "list" } }] })
  const backend = { provider: "supabase", direct: true } as unknown as NonNullable<Parameters<typeof applyChangeSet>[0]["backend"]>
  const after = (files: Record<string, string>, connected: boolean) => applyChangeSet({ manifest, files: { "app/menu.tsx": MENU, ...files }, ...(connected ? { backend } : {}) }, addTags).ws!.files

  it("is read and saved by the connected hook, also by one the AI edited", () => {
    const hook = dataLayerFiles(data, client, "")["hooks/useItems.ts"]
    for (const code of [hook, `${hook}\nexport const pinned = 1\n`]) {
      const next = after({ "hooks/useItems.ts": code }, true)["hooks/useItems.ts"]
      expect(next).toMatch(/const SELECT = "[^"]*\btags\b/)
      expect(next).toMatch(/const COLUMNS[^\n]*"tags":"tags"/)
      expect(next.includes("pinned")).toBe(code !== hook)
    }
  })

  it("is filled in for records a phone saved before it", () => {
    const local = dataLayerFiles(data, "local", "p1")
    const store = after(local, false)["stores/useItemsStore.ts"]
    expect(store).toContain('const EMPTY = {"name":"","price":0,"tags":[]}')
    expect(store).toContain("({ ...EMPTY, ...x })")
    expect(store).toContain('name: "p1:items"')
  })

  it("is filled in for the sample records", () => {
    const grown = { ...manifest, collections: { items: { ...manifest.collections.items, fields: { ...manifest.collections.items.fields, size: { type: "enum", options: ["Small", "Large"] }, due: { type: "date" } } } } } as AppManifest
    expect(dataFromManifest(data, grown).collections[0].seed).toEqual([{ id: "i1", name: "Tea", price: 120, size: "Small" }])
  })
})
