import { describe, expect, it } from "vitest"
import { KIT_PATH, KIT_SOURCE } from "@/lib/app-project/kit"
import { MEDIA_SOURCE } from "@/lib/app-project/kit-media"
import { TOKENS_SOURCE } from "@/lib/app-project/kit-tokens"
import { KIT_EXPORTS, KIT_PROPS_REFERENCE, PLATFORM_KIT_FILES, platformKitUpdates } from "@/lib/app-project/platform-kits"
import { fontsSource } from "@app/shared/app-project/fonts"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import { platformFiles } from "@/lib/app-project/templates"
import { baseWorkspace, data, plan } from "./test-workspace"
import { reanimatedDiagnostics, stripComments } from "@/lib/verify/gates/policy"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { describeScreenLayout, renderGate } from "@/lib/verify/gates/render"
import type { Workspace } from "@app/shared/verify/types"

describe("the kits' own Reanimated hooks", () => {
  // The preview compiles without the worklets plugin, so a reactive hook with no dependency array never updates there
  // (the keyboard lift once sat still in the preview for this reason) while working fine on a phone.
  it("all pass the dependency-array rule generated apps are held to", () => {
    const found = Object.entries(PLATFORM_KIT_FILES).flatMap(([path, source]) => reanimatedDiagnostics(path, stripComments(source)))
    expect(found.filter((d) => d.code === "reanimated_deps")).toEqual([])
  })
})

describe("KIT_SOURCE", () => {
  it("defines the full component set", () => {
    const expected = [
      "IconName", "Tone", "Space", "ScreenProps", "StackProps", "RowProps", "TextProps", "CardProps", "ButtonProps", "IconButtonProps",
      "ListItemProps", "StatProps", "ProgressBarProps", "TextFieldProps", "ToggleProps", "EmptyStateProps", "BadgeProps", "IconProps",
      "SectionProps", "DividerProps", "ListScreenProps", "SearchFieldProps",
      "Screen", "ListScreen", "SearchField", "Stack", "Row", "Text", "Card", "Button", "IconButton", "ListItem", "Stat", "ProgressBar", "TextField", "Toggle",
      "EmptyState", "Badge", "Icon", "Section", "Divider",
    ]
    for (const name of expected) expect(KIT_EXPORTS).toContain(name)
  })

  it("offsets the floating action, the dock and the list end by the tab-aware clearance, never the raw bottom inset", () => {
    // The raw inset is the Android navigation bar, which the native tab bar already sits above: using it lifts the button a bar too high.
    expect(KIT_SOURCE).not.toMatch(/bottom[^\n]*insets\.bottom/)
    expect(KIT_SOURCE).toMatch(/const clearance = keyboardOpen \? 0 : Math\.max\(0, insets\.bottom - below\)/)
  })

  it("reads measureInWindow the way Android reports it: from below the status bar", () => {
    expect(TOKENS_SOURCE).toMatch(/Platform\.OS === "android" \? top : 0/)
    expect(KIT_SOURCE).toMatch(/Dimensions\.get\("screen"\)\.height - windowTop - navBar - open\.height/)
    // Inside a tab the safe area already holds the open keyboard, which must not be taken off twice.
    expect(KIT_SOURCE).toContain("const navBar = navInset >= open.height ? navInset - open.height : navInset")
    expect(MEDIA_SOURCE).toMatch(/const y = measured \+ windowTop/)
  })

  it("drops the bottom clearance while the keyboard is up, as the keyboard covers the home indicator or navigation bar", () => {
    expect(KIT_SOURCE).toMatch(/<KeyboardLift floor=\{below\} navInset=\{navInset\} onOpen=\{setKeyboardOpen\}>/)
  })

  it("lifts a screen with the keyboard events, never useAnimatedKeyboard, measuring the clearance on a view the keyboard never resizes", () => {
    // Edge-to-edge Android does not resize the window for the keyboard. A one-step padding (KeyboardAvoidingView) makes the footer jump, and measuring below on the lifted view makes the clearance flip while the keyboard opens.
    // useAnimatedKeyboard rewrites the Android window insets and resets them on unmount, which doubled the native tab bar after a tab change.
    expect(KIT_SOURCE).not.toMatch(/useAnimatedKeyboard/)
    expect(KIT_SOURCE).toMatch(/Keyboard\.addListener\(/)
    expect(KIT_SOURCE).not.toMatch(/KeyboardAvoidingView/)
    expect(KIT_SOURCE).toMatch(/<View ref=\{rootRef\} onLayout=\{measureBelow\}/)
    expect(KIT_SOURCE).not.toMatch(/<View ref=\{rootRef\} onLayout=\{measureBelow\} style=\{\{ flex: 1, backgroundColor/)
  })

  it("extracts a non-empty props reference bounded by the region markers", () => {
    expect(KIT_PROPS_REFERENCE).toContain("export type ButtonProps")
    expect(KIT_PROPS_REFERENCE).not.toContain("#region")
    expect(KIT_PROPS_REFERENCE).not.toContain("export function")
  })

  it("type-checks cleanly on its own (no screen referencing it)", async () => {
    const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data)
    const ws: Workspace = { files: { ...files, ...PLATFORM_KIT_FILES } }
    const r = await typecheckGate(ws, undefined, "kit-test-standalone")
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([])
  })

  it("type-checks a screen that uses every component correctly", async () => {
    const code = `import * as React from "react"
import { Screen, Stack, Row, Text, Card, Button, IconButton, ListItem, Stat, ProgressBar, TextField, Toggle, EmptyState, Badge, Icon, Section, Divider } from "@/kit"

export default function Home() {
  const [name, setName] = React.useState("")
  return (
    <Screen>
      <Section title="Overview" action={{ label: "See all", onPress: () => {} }}>
        <Stack gap="md">
          <Row justify="between">
            <Text variant="title">Hi there</Text>
            <Badge label="New" tone="primary" />
          </Row>
          <Card onPress={() => {}}>
            <Stat label="Streak" value={3} caption="days" tone="success" />
            <ProgressBar value={0.4} />
          </Card>
          <ListItem title="Habit" subtitle="Daily" trailing={<Icon name="star" tone="warning" />} onPress={() => {}} />
          <TextField label="Name" value={name} onChangeText={setName} />
          <Toggle label="Reminders" value={true} onValueChange={() => {}} />
          <Divider />
          <EmptyState title="Nothing yet" icon="star-outline" action={{ label: "Add", onPress: () => {} }} />
          <Row gap="sm">
            <Button label="Save" onPress={() => {}} icon="checkmark" />
            <Button label="Saving" onPress={() => {}} loading />
            <IconButton icon="trash" label="Delete" onPress={() => {}} tone="danger" />
          </Row>
        </Stack>
      </Section>
    </Screen>
  )
}
`
    const r = await typecheckGate(baseWorkspace(code), undefined, "kit-test-screen")
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([])
  })

  it("actually mounts in the render gate without crashing", async () => {
    const code = `import { Screen, Stack, Row, Text, Card, Button, Stat, ProgressBar, Badge, Divider } from "@/kit"

export default function Home() {
  return (
    <Screen>
      <Stack gap="md">
        <Row justify="between">
          <Text variant="title">Hi there</Text>
          <Badge label="New" />
        </Row>
        <Card>
          <Stat label="Streak" value={3} caption="days" />
          <ProgressBar value={0.4} />
        </Card>
        <Divider />
        <Button label="Save" onPress={() => {}} />
      </Stack>
    </Screen>
  )
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(true)
  }, 15000)

  it("type-checks and mounts the image-led components and the design tokens", async () => {
    const code = `import * as React from "react"
import { View } from "react-native"
import { Screen, Hero, StatHero, MediaCard, Photo, Chip, HScroll, Avatar, AvatarStack, Rating, PriceTag, StickyCTA, Text, Card, useTokens } from "@/kit"

export default function Home() {
  const k = useTokens()
  const [fav, setFav] = React.useState(false)
  return (
    <View style={{ flex: 1 }}>
      <Screen>
        <Hero title="Seaside loft" subtitle="Lisbon" onBack={() => {}} />
        <StatHero label="Current streak" icon="flame" value={12} caption="Best: 19 days" days={[true, true, false, true, true, true, false]} />
        <AvatarStack people={[{ name: "Ana Silva" }, { name: "Bo Chen" }, { name: "Cy Dube" }]} max={2} />
        <HScroll>
          <Chip label="All" selected onPress={() => {}} />
          <Chip label="Beach" icon="sunny-outline" />
        </HScroll>
        <MediaCard title="Loft" subtitle="2 beds" badge="Guest favourite" overlay="$340" favorite={fav} onToggleFavorite={() => setFav(!fav)} meta={<Rating value={4.8} count={120} />} onPress={() => {}} />
        <Card variant="tinted"><Text variant="largeTitle">Hello</Text></Card>
        <Avatar name="Ana Silva" />
        <Photo uri="https://ik.imagekit.io/x/appforge/generated/gen_1.jpg?tr=w-800,q-80" style={{ width: 80, height: 80, borderRadius: 12 }} />
        <Photo style={{ width: 80, height: 80 }} icon="restaurant-outline" />
        <MediaCard title="Pending" image="https://ik.imagekit.io/x/appforge/generated/gen_2.jpg?tr=w-800,q-80" />
        <View style={{ boxShadow: k.shadow.lg }} />
      </Screen>
      <StickyCTA label="Reserve" onPress={() => {}} leading={<PriceTag amount={129} prefix="$" unit="night" />} />
    </View>
  )
}
`
    const ws = baseWorkspace(code)
    const r = await typecheckGate(ws, undefined, "kit-test-media")
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 20000)

  it("type-checks and mounts the responsive pieces: useLayout, a percentage card width, an auto grid", async () => {
    const code = `import { ListScreen, MediaCard, HScroll, Text, useLayout } from "@/kit"

type Row = { id: string; name: string }

export default function Home() {
  const layout = useLayout()
  const cols: number = layout.columns(140)
  return (
    <ListScreen
      numColumns="auto"
      minTileWidth={150}
      data={[{ id: "a", name: "Flour" }, { id: "b", name: "Sugar" }]}
      keyExtractor={(r: Row) => r.id}
      ListHeaderComponent={<HScroll><MediaCard title={layout.size + cols} width="70%" /></HScroll>}
      renderItem={(r: Row) => <Text>{r.name}</Text>}
    />
  )
}
`
    const ws = baseWorkspace(code)
    expect((await typecheckGate(ws, undefined, "kit-test-responsive")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 20000)

  it("type-checks and mounts the focal patterns and the wordmark, and rejects a wrong prop", async () => {
    const code = `import { useState } from "react"
import { Bento, ProgressRing, Screen, SegmentBar, TrendHero, WeekStrip, Wordmark } from "@/kit"

export default function Home() {
  const [day, setDay] = useState(2)
  const days = ["M", "T", "W"].map((label, i) => ({ label, date: 15 + i, done: i < 2 }))
  return (
    <Screen>
      <Wordmark name="Bloom" icon="leaf" size="lg" />
      <WeekStrip days={days} selected={day} onSelect={setDay} />
      <ProgressRing value={0.6} label="3/5" caption="habits today" />
      <TrendHero label="Balance" value="$12,480" delta={-4.2} goodWhenDown series={[8, 9, 7]} seriesLabel="Last 3 weeks" />
      <SegmentBar total="$1,284" segments={[{ label: "Food", value: 420, display: "$420" }, { label: "Rent", value: 800 }]} />
      <Bento items={[{ label: "Streak", value: 14, icon: "flame" }, { label: "Workouts", value: 3 }]} />
    </Screen>
  )
}
`
    const ws = baseWorkspace(code)
    expect((await typecheckGate(ws, undefined, "kit-test-signature")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
    const wrong = baseWorkspace(code.replace('value={0.6}', 'value="60%"'))
    expect((await typecheckGate(wrong, undefined, "kit-test-signature-wrong")).diagnostics.some((d) => d.severity === "error")).toBe(true)
  }, 30000)

  it("draws a screen's backdrop behind its content, the kit's glow or the app's own", async () => {
    const code = (backdrop: string) => `import { View } from "react-native"
import { Screen, Text } from "@/kit"
export default function Home() {
  return <Screen backdrop=${backdrop} header={<Text>Tonight</Text>}><Text>Hi</Text></Screen>
}
`
    for (const backdrop of [`"glow"`, `{<View style={{ flex: 1 }} />}`]) {
      const ws = baseWorkspace(code(backdrop))
      expect((await typecheckGate(ws, ["app/home.tsx"], "kit-backdrop")).diagnostics).toEqual([])
      expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
    }
    const wrong = await typecheckGate(baseWorkspace(code(`"stars"`)), ["app/home.tsx"], "kit-backdrop")
    expect(wrong.ok).toBe(false)
  })

  it("type-checks and mounts a full-bleed ListScreen with sections", async () => {
    const code = `import { ListScreen, Text } from "@/kit"

type Row = { id: string; name: string }
const sections: { title: string; data: Row[] }[] = [
  { title: "Ingredients", data: [{ id: "a", name: "Flour" }] },
  { title: "Method", data: [{ id: "b", name: "Mix" }] },
]

export default function Home() {
  return <ListScreen padded={false} sections={sections} keyExtractor={(r: Row) => r.id} renderItem={(r: Row) => <Text>{r.name}</Text>} />
}
`
    const ws = baseWorkspace(code)
    expect((await typecheckGate(ws, undefined, "kit-test-sections")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 20000)

  it("describes a full-bleed sectioned screen: headings sit at the same left edge as the rows", async () => {
    const code = `import { ListScreen, Text } from "@/kit"

type Row = { id: string; name: string }
const sections: { title: string; data: Row[] }[] = [
  { title: "Ingredients", data: [{ id: "a", name: "Flour" }] },
]

export default function Home() {
  const { margin } = useLayout()
  return <ListScreen padded={false} sections={sections} keyExtractor={(r: Row) => r.id} renderItem={(r: Row) => <View style={{ paddingHorizontal: margin }}><Text>{r.name}</Text></View>} />
}
`.replace('import { ListScreen, Text }', 'import { View } from "react-native"\nimport { ListScreen, Text, useLayout }')
    const outline = await describeScreenLayout(baseWorkspace(code), "app/home.tsx")
    const leftOf = (text: string) => Number(new RegExp(`"${text}" left (\\d+)`).exec(outline)?.[1])
    expect(leftOf("Flour")).toBeGreaterThanOrEqual(16)
    expect(leftOf("Ingredients")).toBe(leftOf("Flour"))
    expect(outline).toMatch(/Ingredients.*kit\/index\.tsx/)
    expect(outline).toMatch(/Flour.*app\/home\.tsx/)
  }, 20000)

  it("describes gaps between children and image proportions", async () => {
    const code = `import { View } from "react-native"
import { Stack, Text, MediaCard } from "@/kit"

export default function Home() {
  return (
    <View style={{ gap: 12 }}>
      <Text>One</Text>
      <MediaCard title="Card" aspectRatio={1.5} />
    </View>
  )
}
`
    const outline = await describeScreenLayout(baseWorkspace(code), "app/home.tsx")
    expect(outline).toMatch(/"One".* gap 12/)
    expect(outline).toMatch(/ratio 1\.5/)
  }, 20000)

  it("type-checks and mounts with a custom font pairing, and an older project without a fonts module still works", async () => {
    const code = `import { Screen, Text, Button, MediaCard } from "@/kit"

export default function Home() {
  return (
    <Screen>
      <Text variant="largeTitle">Hello</Text>
      <MediaCard title="Loft" subtitle="2 beds" />
      <Button label="Go" onPress={() => {}} />
    </Screen>
  )
}
`
    const withFonts = baseWorkspace(code)
    withFonts.files["fonts/index.ts"] = fontsSource("editorial")
    expect((await typecheckGate(withFonts, undefined, "kit-test-fonts")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(withFonts, ["app/home.tsx"])).ok).toBe(true)

    // A stored project built before fonts existed gets the system-font module from the kit resync.
    const { "fonts/index.ts": _dropped, ...older } = withFonts.files
    const resynced = { ...older, ...platformKitUpdates(older) }
    expect(resynced["fonts/index.ts"]).toBe(fontsSource())
  }, 25000)

  it("type-checks and mounts a Screen with a floating action, and rejects a malformed one", async () => {
    const ok = `import { Screen, Text } from "@/kit"

export default function Home() {
  return (
    <Screen fab={{ icon: "add", label: "Add", text: "Sell", onPress: () => {} }}>
      <Text>Hi</Text>
    </Screen>
  )
}
`
    const ws = baseWorkspace(ok)
    expect((await typecheckGate(ws, undefined, "kit-test-fab")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
    const bad = ok.replace('icon: "add"', 'icon: "not-an-icon"')
    expect((await typecheckGate(baseWorkspace(bad), undefined, "kit-test-fab-bad")).diagnostics.some((d) => d.severity === "error")).toBe(true)
  }, 20000)

  it("type-checks and mounts a Screen with a docked bar, with or without a floating action", async () => {
    const ok = `import { Screen, Text } from "@/kit"

export default function Home() {
  return (
    <Screen dock={<Text>Now playing</Text>} fab={{ icon: "add", label: "Add", onPress: () => {} }}>
      <Text>Hi</Text>
    </Screen>
  )
}
`
    const ws = baseWorkspace(ok)
    expect((await typecheckGate(ws, undefined, "kit-test-dock")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
    expect((await renderGate(baseWorkspace(ok.replace(/ fab=\{\{[^}]*\}\}/, "")), ["app/home.tsx"])).ok).toBe(true)
  }, 20000)

  it("type-checks and mounts a Screen with a fixed header and footer", async () => {
    const code = `import { Screen, SearchField, Text, StickyCTA } from "@/kit"

export default function Home() {
  return (
    <Screen header={<Text variant="largeTitle">Home</Text>} footer={<StickyCTA label="Buy" onPress={() => {}} />}>
      <Text>Hi</Text>
    </Screen>
  )
}
`
    const ws = baseWorkspace(code)
    expect((await typecheckGate(ws, undefined, "kit-test-header-footer")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 20000)

  it("type-checks and mounts a full-bleed ParallaxScroll body under a footer", async () => {
    const code = `import { Screen, Text, StickyCTA } from "@/kit"
import { ParallaxScroll } from "@/motion"

export default function Home() {
  return (
    <Screen scroll={false} padded={false} footer={<StickyCTA label="Book" onPress={() => {}} />}>
      <ParallaxScroll header={<Text>Hero</Text>} title="Detail">
        <Text>Body</Text>
      </ParallaxScroll>
    </Screen>
  )
}
`
    const ws = baseWorkspace(code)
    expect((await typecheckGate(ws, undefined, "kit-test-parallax-footer")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 20000)

  it("type-checks and mounts a ListScreen as a list, a grid, sections, a chat, empty and loading", async () => {
    const screen = (props: string) => `import * as React from "react"
import { ListScreen, SearchField, Text, Chip } from "@/kit"

type Row = { id: string; name: string }
const rows: Row[] = [{ id: "1", name: "One" }, { id: "2", name: "Two" }]

export default function Home() {
  const [q, setQ] = React.useState("")
  return (
    <ListScreen
      header={<SearchField value={q} onChangeText={setQ} placeholder="Search" />}
      keyExtractor={(r: Row) => r.id}
      renderItem={(r: Row) => <Text>{r.name}</Text>}
      ${props}
    />
  )
}
`
    const variants: Record<string, string> = {
      list: 'data={rows} fab={{ icon: "add", label: "Add", onPress: () => {} }} empty={{ title: "Nothing yet" }}',
      grid: "data={rows} numColumns={2}",
      sections: 'sections={[{ title: "Today", data: rows }]}',
      chat: 'data={rows} inverted footer={<Text>Composer</Text>}',
      empty: 'data={[]} empty={{ title: "Nothing yet", message: "Add one", icon: "star-outline" }}',
      loading: "data={rows} loading ListHeaderComponent={<Text>Stats</Text>} onRefresh={() => {}} refreshing={false}",
    }
    for (const [name, props] of Object.entries(variants)) {
      const ws = baseWorkspace(screen(props))
      expect((await typecheckGate(ws, undefined, `kit-test-list-${name}`)).diagnostics.filter((d) => d.severity === "error")).toEqual([])
      expect((await renderGate(ws, ["app/home.tsx"])).ok, name).toBe(true)
    }
    const bad = screen("data={rows} numColumns={\"two\"}")
    expect((await typecheckGate(baseWorkspace(bad), undefined, "kit-test-list-bad")).diagnostics.some((d) => d.severity === "error")).toBe(true)
  }, 60000)

  it("type-checks and mounts a Glass surface, and rejects a malformed one", async () => {
    const ok = `import { Glass, Row, Text } from "@/kit"

export default function Home() {
  return (
    <Glass radius="pill" padding="md">
      <Row><Text>Now playing</Text></Row>
    </Glass>
  )
}
`
    const ws = baseWorkspace(ok)
    expect((await typecheckGate(ws, undefined, "kit-test-glass")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
    expect((await typecheckGate(baseWorkspace(ok.replace('radius="pill"', 'radius="huge"')), undefined, "kit-test-glass-bad")).diagnostics.some((d) => d.severity === "error")).toBe(true)
  }, 20000)

  it("rejects an unknown icon name and a wrong prop", async () => {
    const code = `import { Screen, Button, Icon } from "@/kit"

export default function Home() {
  return (
    <Screen>
      <Icon name="not-a-real-icon" />
      <Button label="Go" onPress={() => {}} variant="huge" />
    </Screen>
  )
}
`
    const r = await typecheckGate(baseWorkspace(code), undefined, "kit-test-screen-bad")
    const errors = r.diagnostics.filter((d) => d.severity === "error")
    expect(errors.length).toBeGreaterThan(0)
  })
})
