import { describe, expect, it } from "vitest"
import { policyGate } from "@/lib/verify/gates/policy"
import type { Workspace } from "@app/shared/verify/types"

const hook = `import { useHabitsStore } from "@/stores/useHabitsStore"
export function useHabits() {
  return { items: useHabitsStore((s) => s.items) }
}
`
const store = `import { create } from "zustand"
export const useHabitsStore = create<{ items: string[] }>(() => ({ items: [] }))
`
const direct = `import { Text } from "react-native"
import { useHabitsStore } from "@/stores/useHabitsStore"
export default function Home() {
  const items = useHabitsStore((s) => s.items)
  return <Text>{items.length}</Text>
}
`
const viaHook = `import { Text } from "react-native"
import { useHabits } from "@/hooks/useHabits"
export default function Home() {
  const { items } = useHabits()
  return <Text>{items.length}</Text>
}
`
const withLayer = (screen: string, extra: Record<string, string> = {}): Workspace => ({
  files: { "hooks/useHabits.ts": hook, "stores/useHabitsStore.ts": store, "app/home.tsx": screen, ...extra },
})
const errors = (ws: Workspace, changed?: string[], base?: Workspace) => policyGate(ws, changed, undefined, base).diagnostics.filter((d) => d.code === "data_layer_boundary")

describe("data_layer_boundary", () => {
  it("lets a screen use the hook", () => {
    expect(errors(withLayer(viaHook))).toEqual([])
  })

  it("rejects a screen that reads seed.json, which a connected app no longer uses", () => {
    const seeded = `import { Text } from "react-native"
import seed from "@/data/seed.json"
export default function Home() {
  return <Text>{seed.user.name}</Text>
}
`
    const [d] = errors(withLayer(seeded))
    expect(d).toMatchObject({ file: "app/home.tsx", severity: "error" })
    expect(d.message).toContain('"@/data/seed.json" is only the starting data')
    // The hooks' own stores are seeded from it.
    expect(errors(withLayer(viaHook, { "stores/useHabitsStore.ts": `import seed from "@/data/seed.json"\n${store}` }))).toEqual([])
  })

  it("rejects a screen that imports the store a hook wraps, and names the hook to use", () => {
    const [d] = errors(withLayer(direct))
    expect(d).toMatchObject({ file: "app/home.tsx", severity: "error" })
    expect(d.message).toContain('"@/hooks/useHabits"')
  })

  it("rejects the network client and React Query in a screen or component, but not in a hook or the root layout", () => {
    const query = `import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
export default function Home() { useQuery({ queryKey: ["a"], queryFn: () => api.get("/x") }); return null }
`
    const files = { "lib/api.ts": "export const api = { get: async (_: string) => ({}) }", "hooks/useHabits.ts": `import { api } from "@/lib/api"\nexport const useHabits = () => api\n` }
    expect(errors({ files: { ...files, "app/home.tsx": query } }).map((d) => d.message.match(/"([^"]+)"/)?.[1])).toEqual(["@tanstack/react-query", "@/lib/api"])
    expect(errors({ files: { ...files, "components/Card.tsx": query } })).toHaveLength(2)
    expect(errors({ files: { ...files, "app/_layout.tsx": query } })).toEqual([])
  })

  it("only blocks a file for adding a violation: an older screen that already imports the store keeps editing", () => {
    const before = withLayer(direct)
    const edited = withLayer(direct.replace("items.length", "items.length + 1"))
    expect(errors(edited, ["app/home.tsx"], before)).toEqual([])
    // ...but adding a second one is refused.
    const more = withLayer(direct.replace('import { Text } from "react-native"', 'import { Text } from "react-native"\nimport axios from "axios"'))
    expect(errors(more, ["app/home.tsx"], before)).toHaveLength(1)
  })

  it("does not apply to an app with no hook layer", () => {
    expect(errors({ files: { "stores/useHabitsStore.ts": store, "app/home.tsx": direct } })).toEqual([])
  })

  it("points a store at its own hook even when another hook reads it too", () => {
    const posts = `import { useHabitsStore } from "@/stores/useHabitsStore"\nexport const usePosts = () => useHabitsStore((s) => s.items)\n`
    const [d] = errors(withLayer(direct, { "hooks/usePosts.ts": posts }))
    expect(d.message).toContain('"@/hooks/useHabits"')
  })
})
