import { describe, expect, it } from "vitest"
import { describeStores, selectFiles } from "@/lib/verify/context"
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

describe("describeStores", () => {
  const data = normalizeDataModel({ collections: [{ name: "posts", label: "Posts", fields: [{ name: "text", type: "text" }], seed: [] }], settings: {}, user: { name: "", email: "" } }, "h")

  it("lists every store with its export and state fields, read from the platform's own store file", () => {
    const files = { ...dataLayerFiles(data, "local", "p1"), "app/feed.tsx": "export default 1" }
    expect(describeStores(files)).toBe('- stores/usePostsStore.ts: usePostsStore { items, add, update, remove } (import { usePostsStore } from "@/stores/usePostsStore")')
  })

  it("still names a store it can't read the state of, and is empty with no stores", () => {
    expect(describeStores({ "stores/useCart.ts": "export const useCart = create(() => ({}))" })).toBe('- stores/useCart.ts: useCart (import { useCart } from "@/stores/useCart")')
    expect(describeStores({ "app/feed.tsx": "x" })).toBe("")
  })
})
