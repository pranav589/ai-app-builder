import { describe, expect, it } from "vitest"
import type { AppPlan } from "@app/shared/agent/types"
import { readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import { compileManifest } from "@app/shared/manifest/compile"
import { syncManifest } from "@app/shared/manifest/migrate"
import { dataLayerFiles } from "@/lib/app-project/data-layer"
import { PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import { platformFiles } from "@/lib/app-project/templates"
import { runChange, type ModelAdapter } from "@/lib/verify/run"
import type { ToolCallLog } from "@/lib/verify/tools"
import { docFromWorkspace, workspaceFromDoc } from "@/lib/verify/workspace"

// The change that stopped the earlier generation test ("pin a post": a new stored field and a toggle) replayed
// with a scripted model through the real gates: the engine must accept it end to end, so any remaining failure
// is down to what the model chooses to write, not to a path the platform doesn't offer.

const plan: AppPlan = {
  appName: "Pulse",
  summary: "A feed.",
  targetUsers: "Friends.",
  coreFeatures: ["Posts"],
  navigation: "One tab.",
  design: { style: "Clean", primaryColor: "#4f46e5", accentColor: "#f59e0b", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111111", cornerRadius: "soft", typography: "System" },
  screens: [
    { id: "feed", name: "Feed", purpose: "Posts", keyElements: [], navigatesTo: [], presentation: "tab" },
    { id: "me", name: "Me", purpose: "Profile", keyElements: [], navigatesTo: [], presentation: "tab" },
  ],
}

const data = normalizeDataModel(
  {
    collections: [
      { name: "profiles", label: "Profiles", fields: [{ name: "handle", type: "string" }], seed: [{ id: "p1", handle: "ann" }] },
      { name: "posts", label: "Posts", fields: [{ name: "author", type: "relation", to: "profiles" }, { name: "text", type: "text" }], seed: [{ id: "s1", author: "p1", text: "hello" }] },
    ],
    settings: {},
    user: { name: "Sam", email: "s@x.y" },
  },
  "h"
)

const FEED = `import { Text, View } from "react-native"
import { usePosts } from "@/hooks/usePosts"
export default function Feed() {
  const { items } = usePosts()
  return (
    <View>
      {items.map((p) => (
        <Text key={p.id}>{p.author_?.handle} {p.text}</Text>
      ))}
    </View>
  )
}
`

const ME = `import { Text } from "react-native"
export default function Me() {
  return <Text>Me</Text>
}
`

function appDoc(): AppDoc {
  const base: AppDoc = { v: 2, backend: { provider: "local" }, screens: [
      { id: "feed", name: "Feed", state: "ready", path: "app/(tabs)/feed.tsx", code: FEED },
      { id: "me", name: "Me", state: "ready", path: "app/(tabs)/me.tsx", code: ME },
    ],
    data,
  }
  const manifest = syncManifest(base, plan)
  return readAppDoc({
    ...base,
    manifest,
    files: { ...platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data), ...PLATFORM_KIT_FILES, ...compileManifest(manifest, { connected: false }), ...dataLayerFiles(data, "local", "p1") },
  })
}

const model = (calls: ToolCallLog): ModelAdapter => async () => ({ text: "", toolCalls: calls, modelMs: 1 })

describe("an edit that adds a stored field and a hook action", () => {
  it("passes every gate, regenerates the types, and reaches the data model", async () => {
    const doc = appDoc()
    const hook = doc.files!["hooks/usePosts.ts"]
    const pinned = hook.replace("    remove,\n", "    remove,\n    pin: (id: string, pinned: boolean) => update(id, { pinned }),\n")
    expect(pinned).not.toBe(hook)
    const screen = `import { Pressable, Text, View } from "react-native"
import { usePosts } from "@/hooks/usePosts"
export default function Feed() {
  const { items, pin } = usePosts()
  return (
    <View>
      {items.map((p) => (
        <Pressable key={p.id} role="button" aria-label="Pin" onPress={() => pin(p.id, !(p.pinned ?? false))}>
          <Text>{p.author_?.handle} {p.text} {p.pinned ? "pinned" : ""}</Text>
        </Pressable>
      ))}
    </View>
  )
}
`
    const result = await runChange(
      workspaceFromDoc(doc),
      "Let me pin a post",
      model([
        { name: "patch_manifest", args: { ops: [{ op: "add", path: "/collections/posts/fields/pinned", value: { type: "boolean" } }] } },
        { name: "write_file", args: { path: "hooks/usePosts.ts", content: pinned } },
        { name: "write_file", args: { path: "app/(tabs)/feed.tsx", content: screen } },
      ])
    )
    expect(result.state === "committed" ? "" : result.attempts[0].diagnostics).toBe("")
    if (result.state !== "committed") return
    expect(result.ws.files["data/types.ts"]).toContain("pinned: boolean")
    const next = docFromWorkspace(doc, result.ws)
    expect(next.data?.collections.find((c) => c.name === "posts")?.fields.map((f) => f.name)).toEqual(["author", "text", "pinned"])
    expect(JSON.parse(next.files!["data/schema.json"]).find((c: { name: string }) => c.name === "posts").fields.map((f: { name: string }) => f.name)).toContain("pinned")
  }, 60000)
})
