import { describe, expect, it } from "vitest"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { createServiceCache } from "@/lib/verify/gates/typecheck-core"
import type { Workspace } from "@app/shared/verify/types"
import { platformFiles } from "@/lib/app-project/templates"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import type { AppPlan } from "@app/shared/agent/types"

const plan: AppPlan = {
  appName: "Test App",
  summary: "A test app.",
  targetUsers: "Testers.",
  coreFeatures: ["Habits"],
  navigation: "A single tab.",
  design: {
    style: "Clean",
    primaryColor: "#4f46e5",
    accentColor: "#f59e0b",
    backgroundColor: "#f6f7f9",
    surfaceColor: "#ffffff",
    textColor: "#111111",
    cornerRadius: "soft",
    typography: "System",
  },
  screens: [{ id: "home", name: "Home", purpose: "Show habits", keyElements: [], navigatesTo: ["habit-detail"], presentation: "tab" }],
}

const data = normalizeDataModel(
  {
    collections: [
      {
        name: "habits",
        label: "Habits",
        fields: [
          { name: "title", type: "string" },
          { name: "streak", type: "number" },
        ],
        seed: [{ id: "h1", title: "Drink water", streak: 3, createdAt: "2026-01-01" }],
      },
    ],
    settings: {},
    user: { name: "Alex", email: "alex@example.com" },
  },
  "test-hash"
)

/** A realistic base workspace: the generated platform files plus one screen, so an import like @/theme resolves for real. */
function baseWorkspace(screenCode: string): Workspace {
  const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data)
  return { files: { ...files, "app/home.tsx": screenCode } }
}

/** Same, but with a small AI-written Zustand store too, as a real screen would have -- @/data/types still comes from platformFiles(). */
const HABITS_STORE = `import { create } from "zustand"
import type { Habit } from "@/data/types"

type Store = { habits: Habit[] }
export const useHabitsStore = create<Store>(() => ({ habits: [] }))
export const useHabit = (id: string) => useHabitsStore((s) => s.habits.find((h) => h.id === id))
`
function workspaceWithStore(screenCode: string): Workspace {
  const ws = baseWorkspace(screenCode)
  return { files: { ...ws.files, "stores/useHabitsStore.ts": HABITS_STORE } }
}

const PROJECT_KEY = "typecheck-test"

describe("typecheckGate", () => {
  it("passes a correct screen", async () => {
    const code = `import { View, Text } from "react-native"
import { useHabitsStore } from "@/stores/useHabitsStore"

export default function Home() {
  const habits = useHabitsStore((s) => s.habits)
  return (
    <View>
      {habits.map((h) => (
        <Text key={h.id}>{h.title}</Text>
      ))}
    </View>
  )
}
`
    const r = await typecheckGate(workspaceWithStore(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(true)
  })

  it("flags an untouched screen that imports a helper the change deleted", async () => {
    const code = `import { Text } from "react-native"
import { posterUrl } from "@/components/poster"

export default function Home() {
  return <Text>{posterUrl("/a.jpg")}</Text>
}
`
    // The helper is gone and only its path is in the change: the screen importing it must still be checked.
    const r = await typecheckGate(baseWorkspace(code), ["components/poster.ts"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "TS2307" && d.file?.endsWith("app/home.tsx"))).toBe(true)
  })

  it("flags a wrong prop on a React Native component", async () => {
    const code = `import { View } from "react-native"

export default function Home() {
  return <View notARealProp="x" />
}
`
    const r = await typecheckGate(baseWorkspace(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.severity === "error")).toBe(true)
  })

  it("flags a missing import (a name used but never imported or declared)", async () => {
    const code = `export default function Home() {
  return <View />
}
`
    const r = await typecheckGate(baseWorkspace(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "TS2304")).toBe(true)
  })

  it("flags an import from a module that doesn't exist", async () => {
    const code = `import { Foo } from "left-pad"
export default function Home() {
  return null
}
`
    const r = await typecheckGate(baseWorkspace(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "TS2307")).toBe(true)
  })

  it("flags an unknown collection field", async () => {
    const code = `import { Text } from "react-native"
import { useHabitsStore } from "@/stores/useHabitsStore"

export default function Home() {
  const habits = useHabitsStore((s) => s.habits)
  return <Text>{habits[0]?.notAField}</Text>
}
`
    const r = await typecheckGate(workspaceWithStore(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "TS2339")).toBe(true)
  })

  it("flags an unchecked lookup-by-id null access", async () => {
    const code = `import { Text } from "react-native"
import { useHabit } from "@/stores/useHabitsStore"

export default function Home() {
  const habit = useHabit("h1")
  return <Text>{habit.title}</Text>
}
`
    const r = await typecheckGate(workspaceWithStore(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "TS18048" || d.code === "TS2339")).toBe(true)
  })

  it("flags an expanded relation compared to an id, which empties the list", async () => {
    const code = `import { Text } from "react-native"

type Trip = { id: string; name: string }
type Entry = { id: string; trip: string; readonly trip_?: Trip | null }

export default function Home({ entries, trip }: { entries: Entry[]; trip: Trip }) {
  const mine = entries.filter((e) => e.trip_ === trip.id)
  return <Text>{mine.length}</Text>
}
`
    const r = await typecheckGate(baseWorkspace(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "TS2367" && d.severity === "error")).toBe(true)
  })

  it("flags a handler for something that doesn't exist, which would never run", async () => {
    const code = `import { Text } from "react-native"

const listen = (on: { position?: (x: number) => void }) => Object.keys(on).length

export default function Home() {
  return <Text>{listen({ eventName: () => {} })}</Text>
}
`
    const r = await typecheckGate(baseWorkspace(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "TS2353" && d.severity === "error")).toBe(true)
  })

  it("passes when the lookup's undefined case is handled", async () => {
    const code = `import { Text } from "react-native"
import { useHabit } from "@/stores/useHabitsStore"

export default function Home() {
  const habit = useHabit("h1")
  if (!habit) return <Text>Not found</Text>
  return <Text>{habit.title}</Text>
}
`
    const r = await typecheckGate(workspaceWithStore(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(true)
  })

  it("flags a wrong router.push argument type", async () => {
    const code = `import { router } from "expo-router"
import { Text } from "react-native"

export default function Home() {
  router.push(42)
  return <Text>Home</Text>
}
`
    const r = await typecheckGate(baseWorkspace(code), ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.severity === "error")).toBe(true)
  })

  it("ignores a pre-existing error in a file this change didn't touch", async () => {
    const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data)
    const broken: Workspace = {
      files: {
        ...files,
        "app/old.tsx": `import { View } from "react-native"\nexport default function Old() {\n  return <View notARealProp="x" />\n}\n`,
        "app/home.tsx": `import { View } from "react-native"\nexport default function Home() {\n  return <View />\n}\n`,
      },
    }
    const r = await typecheckGate(broken, ["app/home.tsx"], PROJECT_KEY)
    expect(r.ok).toBe(true)
  })

  it("re-checks warm in well under the CI bound", async () => {
    const code = `import { View, Text } from "react-native"
export default function Home() {
  return (
    <View>
      <Text>Hello</Text>
    </View>
  )
}
`
    const ws = baseWorkspace(code)
    await typecheckGate(ws, ["app/home.tsx"], PROJECT_KEY) // warm the service
    const t0 = performance.now()
    const r = await typecheckGate(ws, ["app/home.tsx"], PROJECT_KEY)
    expect(performance.now() - t0).toBeLessThan(2000)
    expect(r.ok).toBe(true)
  })

  it("keeps projects apart: the same file path in two projects is checked against each one's own code", async () => {
    // Services share the parsed type bundle; each project's own files (all at the same virtual paths) must not leak.
    const clean = baseWorkspace(`import { View } from "react-native"\nexport default function Home() {\n  return <View />\n}\n`)
    const broken = baseWorkspace(`import { View } from "react-native"\nexport default function Home() {\n  return <View notARealProp="x" />\n}\n`)
    for (let round = 0; round < 3; round++) {
      expect((await typecheckGate(clean, ["app/home.tsx"], "isolation-clean")).ok).toBe(true)
      expect((await typecheckGate(broken, ["app/home.tsx"], "isolation-broken")).ok).toBe(false)
    }
  })
})

describe("createServiceCache", () => {
  let created = 0
  const cache = () => createServiceCache(() => ++created, 2, 1000)

  it("reuses a warm entry and drops the least recently used past the cap", () => {
    const c = cache()
    const a = c.get("a", 0)
    c.get("b", 10)
    expect(c.get("a", 20)).toBe(a) // a is now the most recently used
    c.get("c", 30) // evicts b
    expect(c.get("a", 40)).toBe(a)
    expect(c.size()).toBe(2)
    expect(c.get("b", 50)).not.toBe(a) // rebuilt
  })

  it("drops entries idle too long, without waiting for the next lookup", () => {
    const c = cache()
    c.get("a", 0)
    c.get("b", 900)
    c.evictIdle(1500)
    expect(c.size()).toBe(1)
  })
})
