import { describe, expect, it } from "vitest"
import { policyGate } from "@/lib/verify/gates/policy"
import { layoutViolations } from "@/lib/verify/gates/layout"
import type { Workspace } from "@app/shared/verify/types"

const codes = (code: string, file = "app/home.tsx") => layoutViolations(file, code).map((v) => v.code)

const screen = (body: string, imports = `import { Screen, ListScreen, Text, StickyCTA, HScroll, Chip } from "@/kit"`) => `import * as React from "react"
${imports}
import { useTask } from "@/hooks/useTask"
export default function Home() {
  const { items, isLoading } = useTask()
  const filtered = items.filter((i) => i.name)
  return (
    ${body}
  )
}
`

describe("layout gate", () => {
  it("accepts the kit's own structures", () => {
    expect(codes(screen(`<ListScreen header={<Text>Title</Text>} data={filtered} keyExtractor={(i) => i.id} renderItem={(i) => <Text>{i.name}</Text>} />`))).toEqual([])
    expect(codes(screen(`<Screen footer={<StickyCTA label="Buy" onPress={() => {}} />}><Text>Hi</Text></Screen>`))).toEqual([])
    expect(codes(screen(`<Screen><HScroll>{items.map((i) => <Chip key={i.id} label={i.name} />)}</HScroll>{items.slice(0, 3).map((i) => <Text key={i.id}>{i.name}</Text>)}</Screen>`))).toEqual([])
  })

  it("rejects a hand-written vertical list, but not a horizontal one", () => {
    expect(codes(screen(`<Screen><FlatList data={items} renderItem={() => null} /></Screen>`, `import { Screen } from "@/kit"\nimport { FlatList } from "react-native"`))).toContain("layout_list")
    expect(codes(screen(`<Screen><FlatList horizontal data={items} renderItem={() => null} /></Screen>`, `import { Screen } from "@/kit"\nimport { FlatList } from "react-native"`))).not.toContain("layout_list")
  })

  it("rejects a vertical ScrollView inside a Screen, but accepts one in scroll={false}", () => {
    const sv = `import { Screen } from "@/kit"\nimport { ScrollView } from "react-native"`
    expect(codes(screen(`<Screen><ScrollView><Text>x</Text></ScrollView></Screen>`, sv))).toContain("layout_scroll")
    expect(codes(screen(`<Screen scroll={false}><ScrollView><Text>x</Text></ScrollView></Screen>`, sv))).not.toContain("layout_scroll")
  })

  it("rejects mapping a whole collection inside a Screen, directly or after a filter", () => {
    expect(codes(screen(`<Screen>{items.map((i) => <Text key={i.id}>{i.name}</Text>)}</Screen>`))).toContain("layout_map")
    expect(codes(screen(`<Screen>{filtered.map((i) => <Text key={i.id}>{i.name}</Text>)}</Screen>`))).toContain("layout_map")
    expect(codes(screen(`<Screen>{items.filter((i) => i.done).map((i) => <Text key={i.id}>{i.name}</Text>)}</Screen>`))).toContain("layout_map")
  })

  it("accepts rows to choose from, which belong to the form around them", () => {
    expect(codes(screen(`<Screen>{items.map((i) => <Chip key={i.id} label={i.name} selected={i.id === picked} onPress={() => pick(i.id)} />)}</Screen>`))).not.toContain("layout_map")
  })

  it("does not flag a map that isn't a list of records", () => {
    expect(codes(screen(`<Screen>{["a", "b"].map((c) => <Text key={c}>{c}</Text>)}</Screen>`))).toEqual([])
    expect(codes(screen(`<Screen><Text>{items.map((i) => i.name).join(", ")}</Text></Screen>`))).toEqual([])
  })

  it("rejects a bottom bar positioned by hand in a screen, but not in a component", () => {
    const abs = screen(`<Screen><View style={{ position: "absolute", bottom: 0, left: 0, right: 0 }} /></Screen>`, `import { Screen } from "@/kit"\nimport { View } from "react-native"`)
    expect(codes(abs)).toContain("layout_absolute")
    expect(codes(abs, "components/Card.tsx")).not.toContain("layout_absolute")
  })

  it("allows the photo scrim the rules prescribe, anchored to the bottom edge", () => {
    const imports = `import { Screen } from "@/kit"\nimport { LinearGradient } from "expo-linear-gradient"`
    expect(codes(screen(`<Screen><LinearGradient colors={["transparent", "#000"]} style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "60%" }} /></Screen>`, imports))).not.toContain("layout_absolute")
    expect(codes(screen(`<Screen><LinearGradient colors={["transparent", "#000"]} style={[{ position: "absolute", left: 0, right: 0, bottom: 0, height: "60%" }]} /></Screen>`, imports))).not.toContain("layout_absolute")
  })

  describe("responsive rules", () => {
    const rn = `import { Screen } from "@/kit"\nimport { View, Text } from "react-native"\nimport { LinearGradient } from "expo-linear-gradient"`
    const view = (style: string) => screen(`<Screen><View style={${style}} /></Screen>`, rn)

    it("flags a fixed width wider than a small phone, not a narrow one or a maxWidth", () => {
      expect(codes(view(`{ width: 340 }`))).toContain("layout_fixed_width")
      expect(codes(view(`{ minWidth: 320 }`))).toContain("layout_fixed_width")
      expect(codes(view(`{ width: 160 }`))).not.toContain("layout_fixed_width")
      expect(codes(view(`{ maxWidth: 480 }`))).not.toContain("layout_fixed_width")
    })

    it("flags Dimensions.get in a screen, not in a component", () => {
      const code = screen(`<Screen><Text>{Dimensions.get("window").width}</Text></Screen>`, `import { Screen } from "@/kit"\nimport { Dimensions, Text } from "react-native"`)
      expect(codes(code)).toContain("layout_dimensions")
      expect(codes(code, "components/Card.tsx")).not.toContain("layout_dimensions")
    })

    it("flags an inset copied from one phone, not an ordinary padding", () => {
      expect(codes(view(`{ paddingTop: 54 }`))).toContain("layout_inset_literal")
      expect(codes(view(`{ bottom: 34 }`))).toContain("layout_inset_literal")
      expect(codes(view(`{ paddingTop: 16 }`))).not.toContain("layout_inset_literal")
      expect(codes(view(`{ paddingTop: 54 }`), "components/Card.tsx")).not.toContain("layout_inset_literal")
    })

    it("flags a hand-written fontSize, not a type variant", () => {
      expect(codes(view(`{ fontSize: 18 }`))).toContain("layout_font_literal")
      expect(codes(view(`{ fontSize: 18 }`), "components/Card.tsx")).toContain("layout_font_literal")
      expect(codes(view(`{ flex: 1 }`))).not.toContain("layout_font_literal")
    })

    it("flags a scrim placed by top and height percentages, not one pinned to the bottom", () => {
      const grad = (style: string) => screen(`<Screen><LinearGradient colors={["#0000", "#000"]} style={${style}} /></Screen>`, rn)
      expect(codes(grad(`{ position: "absolute", top: "25%", height: "75%", left: 0, right: 0 }`))).toContain("layout_scrim_top")
      expect(codes(grad(`{ position: "absolute", bottom: 0, height: "75%", left: 0, right: 0 }`))).not.toContain("layout_scrim_top")
    })

    it("flags a gradient with nothing on it, but not a background, a scrim, a progress fill or a rule", () => {
      const g = `<LinearGradient colors={t.gradients.primary} style={s.hero} />`
      const fill = `<LinearGradient colors={t.gradients.primary} style={StyleSheet.absoluteFill} />`
      // Set straight into the page, or alone in its box: a colored block that looks like a failed image.
      expect(codes(screen(`<Screen>${g}<Text>Split bills</Text></Screen>`, rn))).toContain("layout_empty_gradient")
      expect(codes(screen(`<Screen><View style={s.strip}>${fill}</View><Text>Hi</Text></Screen>`, rn))).toContain("layout_empty_gradient")
      // Behind content, over a photo, or as a progress fill or a thin rule.
      expect(codes(screen(`<Screen><View>${fill}<Text>On top</Text></View></Screen>`, rn))).not.toContain("layout_empty_gradient")
      expect(codes(screen(`<Screen><View><Image source={{ uri: "x" }} />${fill}</View></Screen>`, rn))).not.toContain("layout_empty_gradient")
      expect(codes(screen(`<Screen><View><LinearGradient colors={t.gradients.primary} style={{ width: \`\${60}%\`, height: 8 }} /></View></Screen>`, rn))).not.toContain("layout_empty_gradient")
      expect(codes(screen(`<Screen><View><LinearGradient colors={t.gradients.primary} style={{ height: 4 }} /></View></Screen>`, rn))).not.toContain("layout_empty_gradient")
    })
  })

  it("rejects a backdrop laid out as a block of the page, but not one passed to the screen or drawn behind a piece of it", () => {
    const imports = `import { Screen, Text } from "@/kit"\nimport { View } from "react-native"\nimport { AuroraBackdrop } from "@/components/AuroraBackdrop"`
    expect(codes(screen(`<Screen><View style={{ height: 400 }}><AuroraBackdrop /></View><Text>Hi</Text></Screen>`, imports))).toContain("layout_backdrop")
    expect(codes(screen(`<Screen><AuroraBackdrop /><Text>Hi</Text></Screen>`, imports))).toContain("layout_backdrop")
    expect(codes(screen(`<><AuroraBackdrop /><Screen><Text>Hi</Text></Screen></>`, imports))).toContain("layout_backdrop")
    expect(codes(screen(`<Screen backdrop={<AuroraBackdrop />}><Text>Hi</Text></Screen>`, imports))).toEqual([])
    expect(codes(screen(`<Screen backdrop="glow"><Text>Hi</Text></Screen>`, imports))).toEqual([])
    expect(codes(screen(`<Screen><View style={{ height: 200 }}><AuroraBackdrop /><Text>Hi</Text></View></Screen>`, imports))).toEqual([])
  })

  it("rejects a circle cut out of a gradient as a backdrop, but not a gradient that fills it or a rounded box elsewhere", () => {
    const blob = `const s = { bloom: { position: "absolute", width: "95%", aspectRatio: 1, borderRadius: 9999, overflow: "hidden" } }`
    expect(codes(blob, "components/AuroraBackdrop.tsx")).toEqual(["layout_hard_glow"])
    expect(codes(blob, "components/KpDial.tsx")).toEqual([])
    expect(codes(`const s = { fill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } }`, "components/AuroraBackdrop.tsx")).toEqual([])
  })

  it("requires the root to be Screen or ListScreen", () => {
    const v = `import { Screen } from "@/kit"\nimport { View } from "react-native"`
    expect(codes(screen(`<View style={{ flex: 1 }}><Screen><Text>x</Text></Screen></View>`, v))).toContain("layout_root")
    expect(codes(screen(`<><Text>x</Text></>`, v))).toContain("layout_root")
    expect(codes(screen(`<><Screen><Text>x</Text></Screen></>`, v))).not.toContain("layout_root")
    expect(codes(screen(`<AppShell><Text>x</Text></AppShell>`, `import { AppShell } from "@/components/AppShell"`))).not.toContain("layout_root")
  })

  it("checks every early return of the screen, not helper components in the same file", () => {
    const code = `import { Screen, Text } from "@/kit"
import { View } from "react-native"
function Row() { return <View /> }
export default function Home({ ok }: { ok: boolean }) {
  if (!ok) return <View />
  return <Screen><Row /></Screen>
}
`
    expect(codes(code)).toEqual(["layout_root"])
  })

  it("follows a screen that returns a component of the same file to that component's root", () => {
    const code = (inner: string) => `import { Screen, Text } from "@/kit"
import { View } from "react-native"
function Editor({ id }: { id: string }) { return ${inner} }
const Host = ({ id }: { id: string }) => <Editor id={id} />
export default function Note() {
  return <Host id="1" />
}
`
    expect(codes(code("<Screen><Text>x</Text></Screen>"))).toEqual([])
    expect(codes(code("<View><Text>x</Text></View>"))).toEqual(["layout_root"])
    const loop = `import { Screen } from "@/kit"
function A(): JSX.Element { return <B /> }
function B(): JSX.Element { return <A /> }
export default function Home() { return <A /> }
`
    expect(codes(loop)).toEqual(["layout_root"])
  })

  it("requires a StickyCTA to be a footer", () => {
    expect(codes(screen(`<Screen><StickyCTA label="Buy" onPress={() => {}} /></Screen>`))).toContain("layout_footer")
    expect(codes(screen(`<Screen footer={<StickyCTA label="Buy" onPress={() => {}} />}><Text>x</Text></Screen>`))).not.toContain("layout_footer")
  })

  it("rejects KeyboardAvoidingView and SafeAreaView in a screen, except inside a Modal", () => {
    const kav = `import { Screen } from "@/kit"\nimport { KeyboardAvoidingView, Modal, Text } from "react-native"`
    expect(codes(screen(`<Screen><KeyboardAvoidingView><Text>x</Text></KeyboardAvoidingView></Screen>`, kav))).toContain("layout_keyboard")
    expect(codes(screen(`<Screen><Modal><KeyboardAvoidingView><Text>x</Text></KeyboardAvoidingView></Modal></Screen>`, kav))).not.toContain("layout_keyboard")
  })

  it("keeps one screen margin: padded={false} only on a single full-bleed visual", () => {
    expect(codes(screen(`<Screen padded={false}><Text>x</Text></Screen>`))).toContain("layout_padded")
    expect(codes(screen(`<ListScreen padded={false} data={[]} keyExtractor={(r) => r.id} renderItem={() => null} />`))).toContain("layout_padded")
    expect(codes(screen(`<Screen scroll={false} padded={false}><Text>x</Text></Screen>`))).not.toContain("layout_padded")
    expect(codes(screen(`<Screen><Hero title="a" rounded={false} /></Screen>`))).not.toContain("layout_padded")
  })
})

describe("layout gate in the policy gate", () => {
  const bad = screen(`<Screen>{items.map((i) => <Text key={i.id}>{i.name}</Text>)}</Screen>`)
  // Stubs so the imports resolve: this block is about the layout rules, not the import rules.
  const ws = (code: string): Workspace => ({ files: { "kit/index.tsx": "export {}", "hooks/useTask.ts": "export {}", "app/home.tsx": code } })
  const found = (w: Workspace, base?: Workspace) => policyGate(w, undefined, undefined, base).diagnostics.filter((d) => d.code.startsWith("layout_"))

  it("blocks a new screen that breaks the anatomy, with a fix the coder can act on", () => {
    expect(policyGate(ws(bad)).ok).toBe(false)
    expect(found(ws(bad)).map((d) => d.code)).toEqual(["layout_map"])
    expect(found(ws(bad))[0].message).toContain("ListScreen")
  })

  it("lets an app built before the rule keep editing, but blocks a violation an edit adds", () => {
    expect(policyGate(ws(bad.replace("Home()", "Home2()")), undefined, undefined, ws(bad)).ok).toBe(true)
    const worse = bad.replace("</Screen>", "{filtered.map((i) => <Text key={i.id}>{i.name}</Text>)}</Screen>")
    expect(policyGate(ws(worse), undefined, undefined, ws(bad)).ok).toBe(false)
  })

  it("accepts every layout the coder prompt teaches", async () => {
    const { VERIFIED_CODER_INSTRUCTIONS } = await import("@/lib/verify/prompts")
    // The examples are JSX fragments: each is wrapped as the return of a screen and must pass.
    const section = VERIFIED_CODER_INSTRUCTIONS.split("# Layout examples")[1].split("# When a request is out of scope")[0]
    const blocks = section.split(/\n(?=[a-z-]+ \()/).slice(1)
    expect(blocks.length).toBeGreaterThanOrEqual(5)
    for (const b of blocks) {
      const jsx = b.split("\n").slice(1).filter((l) => /^ {2}/.test(l)).join("\n")
      const code = `import { Screen, ListScreen } from "@/kit"\nconst items: { id: string }[] = []\nexport default function Home() {\n  const today = items\n  return (\n${jsx}\n  )\n}\n`
      expect(codes(code), b.split("\n")[0]).toEqual([])
    }
  })
})
