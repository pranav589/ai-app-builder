import { describe, expect, it } from "vitest"
import { asksAboutLook, describeStores, changeEvidence, filesAskedFor, kitPartsBehind, liveDataHidden, recordsHidden, sameLayout, selectFiles, writersBehind } from "@/lib/verify/context"
import { dataLayerFiles } from "@/lib/app-project/data-layer"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import type { Workspace } from "@app/shared/verify/types"

const ws: Workspace = {
  files: {
    "app/home.tsx": `import { View } from "react-native"\nimport { Card } from "@/components/Card"\nimport { formatDate } from "@/lib/date"\nexport default function Home() { return null }\n`,
    "app/profile.tsx": `export default function Profile() { return null }\n`,
    "components/Card.tsx": `export function Card() { return null }\n`,
    "lib/date.ts": `export function formatDate() { return "" }\n`,
    "lib/backend/index.ts": "// platform file, not app-owned",
    "theme/index.tsx": "// platform file, not app-owned",
  },
}

describe("recordsHidden", () => {
  const events = { fields: { title: { type: "string" }, kind: { type: "enum" } }, seed: [{ id: "e1", title: "Warehouse Jazz Night", kind: "music" }] }
  const app = (code: string): Workspace => ({ files: { "app/my.tsx": code }, manifest: { collections: { events } } })
  const list = app(`import { useEvents } from "@/hooks/useEvents"`)

  it("is true when a list's records are not in the outline, false when they are", () => {
    expect(recordsHidden(list, "app/my.tsx", `"My events" left 16\n"No events yet" left 16`)).toBe(true)
    expect(recordsHidden(list, "app/my.tsx", `"Warehouse Jazz Night" left 16`)).toBe(false)
  })

  it("is false for a screen that lists no records", () => {
    expect(recordsHidden(app(`import { useAuth } from "@/hooks/useAuth"`), "app/my.tsx", `"Settings" left 16`)).toBe(false)
  })
})

describe("selectFiles", () => {
  it("includes the target plus its local component and lib imports", () => {
    const out = selectFiles(ws, ["app/home.tsx"])
    expect(out.map((f) => f.path).sort()).toEqual(["app/home.tsx", "components/Card.tsx", "lib/date.ts"])
  })

  it("follows a screen to its hook and on to the store behind it, but no further", () => {
    const layered: Workspace = {
      files: {
        "app/home.tsx": `import { useHabits } from "@/hooks/useHabits"\nexport default function Home() { return null }\n`,
        "hooks/useHabits.ts": `import { useHabitsStore } from "@/stores/useHabitsStore"\nexport const useHabits = () => useHabitsStore\n`,
        "stores/useHabitsStore.ts": `import { helper } from "@/lib/helper"\nexport const useHabitsStore = helper\n`,
        "lib/helper.ts": `export const helper = 1\n`,
      },
    }
    expect(selectFiles(layered, ["app/home.tsx"]).map((f) => f.path)).toEqual(["app/home.tsx", "hooks/useHabits.ts", "stores/useHabitsStore.ts"])
  })

  it("doesn't pull in a sibling screen's imports", () => {
    const out = selectFiles(ws, ["app/profile.tsx"])
    expect(out.map((f) => f.path)).toEqual(["app/profile.tsx"])
  })

  it("supports multiple targets", () => {
    const out = selectFiles(ws, ["app/home.tsx", "app/profile.tsx"])
    expect(out.map((f) => f.path).sort()).toEqual(["app/home.tsx", "app/profile.tsx", "components/Card.tsx", "lib/date.ts"])
  })

  it("falls back to every app-owned file when given no targets", () => {
    const out = selectFiles(ws, [])
    expect(out.map((f) => f.path).sort()).toEqual(["app/home.tsx", "app/profile.tsx", "components/Card.tsx", "lib/date.ts"])
  })

  it("falls back to every app-owned file when the target doesn't exist", () => {
    const out = selectFiles(ws, ["app/missing.tsx"])
    expect(out.map((f) => f.path).sort()).toEqual(["app/home.tsx", "app/profile.tsx", "components/Card.tsx", "lib/date.ts"])
  })
})

describe("writersBehind", () => {
  const list = `import { useExpenses } from "@/hooks/useExpenses"\nexport default function List() { const { items } = useExpenses(); return null }\n`
  const layered: Workspace = {
    files: {
      "app/expenses.tsx": list,
      "app/summary.tsx": list,
      "app/quick-add.tsx": `import { useExpenses } from "@/hooks/useExpenses"\nconst expenses = useExpenses()\nexpenses.create({})\n`,
      "app/roommates.tsx": `import { useRoommates } from "@/hooks/useRoommates"\nconst { create } = useRoommates()\n`,
      "components/ExpenseForm.tsx": `import { useExpenses } from "@/hooks/useExpenses"\nconst {\n  items,\n  create,\n} = useExpenses()\n`,
      "hooks/useExpenses.ts": "export const useExpenses = () => ({})\n",
    },
  }

  it("finds the files that save what a screen shows, not ones that only read it or save something else", () => {
    expect(writersBehind(layered, selectFiles(layered, ["app/expenses.tsx"])).map((f) => f.path)).toEqual(["app/quick-add.tsx", "components/ExpenseForm.tsx"])
  })

  it("leaves out a file the edit already has", () => {
    expect(writersBehind(layered, selectFiles(layered, ["app/expenses.tsx", "app/quick-add.tsx"])).map((f) => f.path)).toEqual(["components/ExpenseForm.tsx"])
  })
})

describe("filesAskedFor", () => {
  const shown = [{ path: "app/home.tsx" }]

  it("finds an app file the reply names that it wasn't given", () => {
    expect(filesAskedFor(ws, shown, "app/home.tsx is fine. Could you share app/profile.tsx?")).toEqual(["app/profile.tsx"])
  })

  it("finds a screen the reply says it doesn't have by its name, but not one an ordinary question mentions", () => {
    expect(filesAskedFor(ws, shown, "That needs the Profile screen's code, which I don't have here. If you send me that screen, I'll do it.")).toEqual(["app/profile.tsx"])
    expect(filesAskedFor(ws, shown, "Should the button go on the Home screen or the Profile screen?")).toEqual([])
  })

  it("ignores platform files, files that don't exist and ordinary questions", () => {
    expect(filesAskedFor(ws, shown, "I need theme/index.tsx and app/settings.tsx. Which colour do you want?")).toEqual([])
  })
})

describe("describeStores", () => {
  const data = normalizeDataModel({ collections: [{ name: "posts", label: "Posts", fields: [{ name: "text", type: "text" }], seed: [] }], settings: {}, user: { name: "", email: "" } }, "h")

  it("lists every store with its export and state fields, read from the platform's own store file", () => {
    const files = { ...dataLayerFiles(data, "local", "p1"), "app/feed.tsx": "export default 1" }
    expect(describeStores(files)).toBe('- stores/usePostsStore.ts: usePostsStore { items, add, update, remove } (import { usePostsStore } from "@/stores/usePostsStore")')
  })

  it("shows a store the AI wrote itself whole, with the hook that reads it, so an edit to another screen knows its fields", () => {
    const code = "type Prefs = { homeName: string }\nexport const useSettingsStore = create<Prefs>()(() => ({ homeName: 'Oslo' }))"
    const out = describeStores({ "stores/useSettingsStore.ts": code, "hooks/useSettings.ts": 'import { useSettingsStore } from "@/stores/useSettingsStore"', "hooks/useOther.ts": "" })
    expect(out).toContain("which screens read through hooks/useSettings.ts. Its code:")
    expect(out).toContain("homeName: string")
    expect(out).not.toContain("useOther")
  })

  it("is empty with no stores", () => {
    expect(describeStores({ "app/feed.tsx": "x" })).toBe("")
  })
})

describe("kitPartsBehind", () => {
  const kit = ["import x from 'y'", "", "export function Alpha() {", "  return 1", "}", "", "export function Beta() {", "  const a = 2", "  return a", "}"].join("\n")
  const ws = { files: { "kit/index.tsx": kit } }

  it("returns only the first kit component that drew a line, and ignores app files", () => {
    const layout = ['"A" left 0 right 0 size 14 (kit/index.tsx:4)', '"B" left 0 right 0 size 14 (kit/index.tsx:8)', '"C" left 0 right 0 size 14 (kit/index.tsx:9)', '"D" left 0 right 0 size 14 (app/home.tsx:3)'].join("\n")
    const out = kitPartsBehind(layout, ws)
    expect(out).toBe("export function Alpha() {\n  return 1\n}")
  })

  it("is empty when no line came from the kit", () => {
    expect(kitPartsBehind('"D" left 0 right 0 size 14 (app/home.tsx:3)', ws)).toBe("")
  })
})

describe("sameLayout and changeEvidence", () => {
  it("ignores line numbers, so a comment above does not look like a visible change", () => {
    expect(sameLayout('"A" left 16 (app/home.tsx:4)', '"A" left 16 (app/home.tsx:5)')).toBe(true)
    expect(sameLayout('"A" left 16 (app/home.tsx:4)', '"A" left 24 (app/home.tsx:4)')).toBe(false)
  })

  it("lists the layout lines that differ and the lines each file gained", () => {
    const before = { files: { "app/home.tsx": "a\nb" } }
    const after = { files: { "app/home.tsx": "a\n// note\nb\ngap: 12" } }
    const out = changeEvidence(before, after, ["app/home.tsx"], '"A" left 16 (app/home.tsx:4)\n"B" left 16 (app/home.tsx:6)', '"A" left 16 (app/home.tsx:5)\n"B" left 24 (app/home.tsx:7)', { before: "x", after: "x" })
    expect(out).toContain('"B" left 24')
    expect(out).not.toContain('"A" left 16')
    expect(out).toContain("+ gap: 12")
    expect(out).not.toContain("Who may do what")
  })

  it("shows a change of access rules, which no file or layout line does", () => {
    const ws = { files: {} }
    const out = changeEvidence(ws, ws, [], "", "", { before: "update: owner", after: "update: creator or book's owner" })
    expect(out).toMatch(/Who may do what[\s\S]*update: owner[\s\S]*creator or book's owner/)
  })
})

describe("liveDataHidden", () => {
  const before = { files: { "app/alerts.tsx": 'import { useForecast } from "@/hooks/useForecast"\nconst a = 1', "hooks/useForecast.ts": "fetch(URL)" } }
  const after = (files: Record<string, string>) => ({ files: { ...before.files, ...files } })

  it("is true when a change reads or fetches live data differently, which the render has none of", () => {
    const screen = after({ "app/alerts.tsx": `${before.files["app/alerts.tsx"]}\nconst { data } = useForecast()` })
    expect(liveDataHidden(before, screen, ["app/alerts.tsx"], "app/alerts.tsx")).toBe(true)
    expect(liveDataHidden(before, after({ "hooks/useForecast.ts": "fetch(URL2)" }), ["hooks/useForecast.ts"], "app/alerts.tsx")).toBe(true)
  })

  it("is false for a restyle of that screen, and for a screen with no live data", () => {
    const restyled = after({ "app/alerts.tsx": `${before.files["app/alerts.tsx"]}\nconst size = 20` })
    expect(liveDataHidden(before, restyled, ["app/alerts.tsx"], "app/alerts.tsx")).toBe(false)
    const local = { files: { "app/home.tsx": "const { items } = useHabits()", "hooks/useHabits.ts": "useHabitsStore()" } }
    expect(liveDataHidden({ files: {} }, local, ["app/home.tsx"], "app/home.tsx")).toBe(false)
  })
})

describe("asksAboutLook", () => {
  it("takes a word that is only sometimes about looks for it only in a phrase that is", () => {
    expect(asksAboutLook("the space station altitude should follow km or mi")).toBe(false)
    expect(asksAboutLook("it says none is coming. Show the right next time.")).toBe(false)
    expect(asksAboutLook("move the price to the right and leave more space")).toBe(true)
    expect(asksAboutLook("the chips are too close")).toBe(true)
  })

  it("recognises requests about appearance and not behaviour", () => {
    expect(asksAboutLook("make the Cookbook title bigger")).toBe(true)
    expect(asksAboutLook("the chips are too close to the heading")).toBe(true)
    expect(asksAboutLook("save the recipe when I tap the bookmark")).toBe(false)
  })
})
