import { describe, expect, it } from "vitest"
import { policyGate } from "@/lib/verify/gates/policy"
import { missingLoadingState, withListLoading } from "@/lib/verify/gates/loading-state"
import type { Workspace } from "@app/shared/verify/types"

const hook = `import { useTaskStore } from "@/stores/useTaskStore"
export function useTask() {
  return { items: useTaskStore((s) => s.items), isLoading: false }
}
`
const store = `import { create } from "zustand"
export const useTaskStore = create<{ items: string[] }>(() => ({ items: [] }))
`
const screen = (body: string) => `import { Text } from "react-native"
import { useTask } from "@/hooks/useTask"
export default function Tasks() {
  ${body}
  return <Text>{String(items?.length)}</Text>
}
`
const ws = (code: string): Workspace => ({ files: { "hooks/useTask.ts": hook, "stores/useTaskStore.ts": store, "app/tasks.tsx": code } })
const diags = (w: Workspace, base?: Workspace) => policyGate(w, undefined, undefined, base).diagnostics.filter((d) => d.code === "missing_loading_state")

describe("missingLoadingState", () => {
  it("flags records read without isLoading", () => {
    expect(missingLoadingState(screen("const { items, create } = useTask()"))).toEqual(["useTask"])
    expect(missingLoadingState(`const { item: task } = useTaskItem(id)`)).toEqual(["useTaskItem"])
  })

  it("accepts isLoading, isPending, an alias of it, or a property read", () => {
    expect(missingLoadingState(screen("const { items, isLoading } = useTask()"))).toEqual([])
    expect(missingLoadingState(screen("const { items, isPending } = useTask()"))).toEqual([])
    expect(missingLoadingState(screen("const { items, isLoading: loading } = useTask()"))).toEqual([])
    expect(missingLoadingState(`const q = useTask(); const { items } = useTask(); if (q.isLoading) return null`)).toEqual([])
  })

  it("ignores hooks that return no records, and the account hook", () => {
    expect(missingLoadingState(`const { create, remove } = useTask()`)).toEqual([])
    expect(missingLoadingState(`const { user, items: owned } = useAuth()`)).toEqual([])
  })

  it("is not satisfied by another hook's isLoading in the same file", () => {
    expect(missingLoadingState(`const { user, isLoading: authLoading } = useAuth()\nconst { items } = useTask()`)).toEqual(["useTask"])
  })
})

describe("withListLoading", () => {
  const list = (names: string, props = "") => `const ${names} = useTask()\n  return <ListScreen${props} data={items} keyExtractor={(t) => t.id} renderItem={row} />`

  it("hands the one hook's isLoading to the one list, which passes the gate", () => {
    const fixed = withListLoading(list("{ items, remove }"))
    expect(fixed).toContain("const { items, remove, isLoading } = useTask()")
    expect(fixed).toContain("<ListScreen loading={isLoading} data={items}")
    expect(missingLoadingState(fixed)).toEqual([])
  })

  it("leaves alone what has more than one right answer", () => {
    for (const code of [
      list("{ items, isLoading }"),
      list("{ items }", " loading={busy}"),
      `const { items: people } = usePeople()\n${list("{ items }")}`,
      `const { items } = useTask()\n  return <Screen>{items.length}</Screen>`,
    ])
      expect(withListLoading(code)).toBe(code)
  })
})

describe("missing_loading_state gate", () => {
  it("only warns about a second hook when the file already shows a loading state", () => {
    const d = diags(ws(screen("const { items, isLoading } = useTask(); const { items: people } = usePeople()")))
    expect(d.map((x) => x.severity)).toEqual(["warning"])
  })

  it("rejects a new screen that reads items without isLoading, with a fixable message", () => {
    const d = diags(ws(screen("const { items } = useTask()")))
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ file: "app/tasks.tsx", severity: "error" })
    expect(d[0].message).toContain("isLoading")
  })

  it("passes a screen that reads isLoading", () => {
    expect(diags(ws(screen("const { items, isLoading } = useTask()")))).toEqual([])
  })

  it("lets a screen that already lacked it keep editing, but blocks a new miss", () => {
    const before = ws(screen("const { items } = useTask()"))
    expect(diags(ws(screen("const { items } = useTask() // tweaked")), before)).toEqual([])
    const added = ws(`${screen("const { items } = useTask()")}\nfunction Other() { const { items } = useTask(); return null }\n`)
    expect(diags(added, before)).toHaveLength(1)
  })

  it("does not apply to an app with no hook layer", () => {
    expect(diags({ files: { "app/tasks.tsx": screen("const { items } = useTask()") } })).toEqual([])
  })
})
