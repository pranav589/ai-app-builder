import { describe, expect, it } from "vitest"
import { changesEveryScreen, isAppOwned, isPlatformOwned } from "@app/shared/verify/ownership"
import { STYLE_PATH, STYLE_SOURCE } from "@/lib/app-project/kit-style"
import { PLATFORM_KIT_FILES, platformKitUpdates } from "@/lib/app-project/platform-kits"
import { renderGate } from "@/lib/verify/gates/render"
import { screensToCheck } from "@/lib/verify/gates/render-host"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { runChange, type ModelAdapter } from "@/lib/verify/run"
import type { ToolCallLog } from "@/lib/verify/tools"
import { baseWorkspace } from "./test-workspace"

const SCREEN = `import { Button, Card, Chip, Screen, SearchField, Text, TextField } from "@/kit"

export default function Home() {
  return (
    <Screen>
      <Text variant="title">Today</Text>
      <Card><Text>Hello</Text></Card>
      <Button label="Save" onPress={() => {}} />
      <Chip label="All" />
      <SearchField value="" onChangeText={() => {}} />
      <TextField label="Name" value="" onChangeText={() => {}} />
    </Screen>
  )
}
`

const PILL = STYLE_SOURCE.replace('button: "lg"', 'button: "pill"').replace("button: 52", "button: 56").replace('title: { size: 28, lineHeight: 34,', 'title: { size: 32, lineHeight: 38,')
const model = (calls: ToolCallLog): ModelAdapter => async () => ({ text: "", toolCalls: calls, modelMs: 1 })
const errors = async (files: Record<string, string>, key: string) => (await typecheckGate({ files }, undefined, key)).diagnostics.filter((d) => d.severity === "error")

describe("a style set by hand on a kit component", () => {
  const LOOK = `style={{ color: "#ff0000", fontSize: 21, fontWeight: "700", backgroundColor: "#00ff00", borderRadius: 3, paddingTop: 7, shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, shadowColor: "#000", elevation: 4 }}`
  const ALL = `import { AvatarStack, Avatar, Badge, Bento, Button, Card, Chip, Divider, EmptyState, Glass, Hero, HScroll, Icon, IconButton, ListItem, MediaCard, PriceTag, ProgressBar, ProgressRing, Rating, Row, Screen, SearchField, Section, SegmentBar, Stack, Stat, StatHero, StickyCTA, Text, TextField, TimeField, Toggle, TrendHero, WeekStrip, Wordmark } from "@/kit"
import { Stagger } from "@/motion"

export default function Home() {
  const go = () => {}
  return (
    <Screen LOOK>
      <Text LOOK>Hello</Text>
      <Button LOOK label="Save" onPress={go} icon="add" />
      <Card LOOK><Glass LOOK><Row LOOK><Stack LOOK><Divider LOOK /></Stack></Row></Glass></Card>
      <IconButton LOOK icon="add" label="Add" onPress={go} />
      <ListItem LOOK title="One" subtitle="Two" />
      <ListItem LOOK title="One" onPress={go} />
      <Stat LOOK label="Steps" value={3} />
      <ProgressBar LOOK value={0.5} />
      <SearchField LOOK value="" onChangeText={go} />
      <TextField LOOK label="Name" value="" onChangeText={go} />
      <Toggle LOOK label="On" value onValueChange={go} />
      <TimeField LOOK label="At" value="08:00" onChange={go} />
      <EmptyState LOOK title="None" message="Yet" />
      <Badge LOOK label="New" />
      <Icon LOOK name="add" />
      <Section LOOK title="More"><Chip LOOK label="All" /></Section>
      <Hero LOOK title="Trip" /><StatHero LOOK value={3} label="Days" />
      <HScroll LOOK><MediaCard LOOK title="Rome" onPress={go} /></HScroll>
      <Avatar LOOK name="Ada" /><AvatarStack LOOK people={[{ name: "Ada" }]} />
      <Rating LOOK value={4} /><PriceTag LOOK amount={3} /><StickyCTA LOOK label="Go" onPress={go} />
      <Wordmark LOOK name="App" /><ProgressRing LOOK value={0.5} label="5" /><TrendHero LOOK value={3} label="Up" />
      <WeekStrip LOOK selected={0} days={[{ label: "M", date: 1 }]} /><SegmentBar LOOK segments={[{ label: "a", value: 1 }]} /><Bento LOOK items={[{ label: "a", value: 1 }, { label: "b", value: 2 }]} />
      <Stagger style={{ gap: 4 }}><Text>In</Text></Stagger>
    </Screen>
  )
}
`.replaceAll("LOOK", LOOK)

  it("type-checks and mounts on every component that takes one, and is not part of what the AI is told", async () => {
    const ws = baseWorkspace(ALL)
    expect(await errors(ws.files, "kit-own-style")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
    expect(PLATFORM_KIT_FILES["kit/tokens.ts"]).toMatch(/#endregion props[\s\S]*export type Styled/)
  })
})

describe("the app's own style (kit/style.ts)", () => {
  it("is written into every app, and is the one kit file the app owns", () => {
    expect(baseWorkspace(SCREEN).files[STYLE_PATH]).toBe(STYLE_SOURCE)
    expect(isAppOwned(STYLE_PATH)).toBe(true)
    expect(isPlatformOwned(STYLE_PATH)).toBe(false)
    expect(isPlatformOwned("kit/index.tsx") && !isAppOwned("kit/index.tsx")).toBe(true)
    expect(isAppOwned("kit/base.tsx") || isAppOwned("kit/custom/Button.tsx")).toBe(false)
  })

  it("is added to an older app that lacks it, and never overwritten once the app has edited it", () => {
    const { [STYLE_PATH]: _own, ...older } = baseWorkspace(SCREEN).files
    expect(platformKitUpdates(older)[STYLE_PATH]).toBe(STYLE_SOURCE)
    expect(platformKitUpdates({ ...older, [STYLE_PATH]: PILL })[STYLE_PATH]).toBeUndefined()
  })

  it("makes a change to it re-check every screen, not just the ones that import it", () => {
    const ws = baseWorkspace(SCREEN)
    expect(screensToCheck(ws, ["theme/index.tsx"])).toEqual([])
    expect(screensToCheck(ws, [STYLE_PATH])).toEqual(["app/home.tsx"])
    expect(changesEveryScreen(STYLE_PATH) && !changesEveryScreen("kit/index.tsx")).toBe(true)
  })

  it("type-checks and mounts with the defaults and with a restyled copy, and rejects a value it does not allow", async () => {
    const ws = baseWorkspace(SCREEN)
    expect(await errors(ws.files, "kit-style-default")).toEqual([])
    const restyled = { ...ws, files: { ...ws.files, [STYLE_PATH]: PILL } }
    expect(await errors(restyled.files, "kit-style-pill")).toEqual([])
    expect((await renderGate(restyled, ["app/home.tsx"])).ok).toBe(true)
    expect((await errors({ ...ws.files, [STYLE_PATH]: STYLE_SOURCE.replace('button: "lg"', 'button: "huge"') }, "kit-style-bad")).length).toBeGreaterThan(0)
  }, 60000)

  it("can be rewritten by an edit, which the gates accept like any app file", async () => {
    const result = await runChange(baseWorkspace(SCREEN), "Make the buttons pill-shaped and the titles bigger", model([{ name: "write_file", args: { path: STYLE_PATH, content: PILL } }]))
    expect(result.state === "committed" ? "" : result.attempts[0].diagnostics).toBe("")
    if (result.state === "committed") expect(result.ws.files[STYLE_PATH]).toBe(PILL)
  }, 60000)
})
