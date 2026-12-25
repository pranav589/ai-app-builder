// Renders the platform kit's components (kit/index.tsx, kit/media.tsx) on two gallery screens under a few contrasting
// themes and phone widths, and saves a PNG of each, so the kit's look can be judged (and compared before and after a
// change) without building an app.
// Usage: node --import tsx scripts/kit-gallery.ts [out-dir] [--exemplars]   (default eval/runs/kit-gallery)
//   --exemplars renders the example screens the coder is shown (agent/exemplars) instead of the kit's own gallery
import { mkdirSync } from "node:fs"
import path from "node:path"

import { DEVICES, type DeviceProfile } from "@app/shared/preview/devices"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import type { AppPlan } from "@app/shared/agent/types"
import { platformFiles } from "../src/services/app-project/templates"
import { PLATFORM_KIT_FILES } from "../src/services/app-project/platform-kits"
import { data, plan } from "../src/services/app-project/__tests__/test-workspace"
import { EXEMPLARS } from "../src/services/agent/exemplars"
import { openPreview } from "./preview-page"

const exemplars = process.argv.includes("--exemplars")
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "eval/runs/kit-gallery"

const CONTROLS = `import { useState } from "react"
import { Badge, Button, Card, Chip, Divider, EmptyState, HScroll, Icon, IconButton, ListItem, ProgressBar, Row, Screen, SearchField, Section, Stack, Stat, Text, TextField, Toggle } from "@/kit"

export default function Home() {
  const [on, setOn] = useState(true)
  const [q, setQ] = useState("")
  return (
    <Screen header={<Stack gap="sm"><Text variant="largeTitle">Gallery</Text><SearchField value={q} onChangeText={setQ} placeholder="Search" /></Stack>}>
      <HScroll><Chip label="All" selected /><Chip label="Active" icon="flash-outline" /><Chip label="Done" /><Chip label="Archived" /></HScroll>
      <Section title="Typography" action={{ label: "See all", onPress: () => {} }}>
        <Text variant="title">Title text</Text><Text variant="heading">Heading text</Text><Text variant="body">Body copy that runs a little longer so the line height and measure are visible.</Text>
        <Text variant="callout" tone="muted">Callout muted</Text><Text variant="caption" tone="muted">Caption muted</Text><Text variant="label">Label</Text>
      </Section>
      <Section title="Buttons">
        <Button label="Primary action" onPress={() => {}} icon="add" />
        <Row gap="sm"><Button label="Secondary" variant="secondary" onPress={() => {}} /><Button label="Ghost" variant="ghost" onPress={() => {}} /><Button label="Delete" variant="danger" onPress={() => {}} /></Row>
        <Button label="Saving" onPress={() => {}} loading /><Button label="Disabled" onPress={() => {}} disabled />
        <Row gap="md"><IconButton icon="heart-outline" label="Like" onPress={() => {}} /><IconButton icon="share-outline" label="Share" onPress={() => {}} /><Badge label="New" /><Badge label="Paid" tone="success" /><Badge label="Late" tone="danger" /></Row>
      </Section>
      <Section title="Cards">
        <Card><Text variant="heading">Elevated</Text><Text variant="callout" tone="muted">The default surface for grouped content.</Text></Card>
        <Card variant="outlined"><Text variant="heading">Outlined</Text><Text variant="callout" tone="muted">A hairline instead of a shadow.</Text></Card>
        <Card variant="tinted"><Text variant="heading">Tinted</Text><Text variant="callout" tone="muted">A highlighted block.</Text></Card>
        <Row gap="md"><Stat label="Spent" value="$1,284" caption="+12% this week" /><Stat label="Streak" value={14} caption="days" /></Row>
        <ProgressBar value={0.62} />
      </Section>
      <Section title="List and forms">
        <Card padding="sm">
          <ListItem title="Morning run" subtitle="6:30 AM · 5 km" leading={<Icon name="walk-outline" />} trailing={<Icon name="chevron-forward" tone="muted" />} onPress={() => {}} />
          <Divider />
          <ListItem title="Read for 20 minutes" subtitle="Daily" leading={<Icon name="book-outline" />} trailing={<Badge label="Done" tone="success" />} onPress={() => {}} />
          <Divider />
          <ListItem title="A deliberately long title that has to truncate or wrap in a narrow row" subtitle="Subtitle" onPress={() => {}} />
        </Card>
        <TextField label="Name" value="Alex" onChangeText={() => {}} placeholder="Your name" />
        <Toggle label="Notifications" description="Remind me every morning" value={on} onValueChange={setOn} />
      </Section>
      <EmptyState title="Nothing here yet" message="Add your first item to get started." icon="sparkles-outline" action={{ label: "Add item", onPress: () => {} }} />
    </Screen>
  )
}
`

const MEDIA = `import { Avatar, AvatarStack, Badge, Hero, HScroll, MediaCard, PriceTag, Rating, Row, Screen, Section, Stack, StatHero, StickyCTA, Text } from "@/kit"

export default function Home() {
  return (
    <Screen footer={<StickyCTA label="Reserve" onPress={() => {}} leading={<PriceTag amount={129} prefix="$" unit="night" />} />}>
      <Stack gap="xs"><Text variant="caption" tone="muted">Good morning</Text><Text variant="largeTitle">Today</Text></Stack>
      <StatHero value="14" label="Day streak" caption="Your best so far" icon="flame" days={[true, true, true, true, false, true, true]} />
      <Section title="Featured" action={{ label: "See all", onPress: () => {} }}>
        <HScroll>
          <MediaCard width="70%" title="Lakeside cabin" subtitle="Lake Tahoe" badge="Superhost" overlay="$129" meta={<Rating value={4.8} count={120} />} />
          <MediaCard width="70%" title="City loft" subtitle="Brooklyn" meta={<Rating value={4.6} count={88} />} />
        </HScroll>
      </Section>
      <Hero title="Sunset Villa" subtitle="Santorini, Greece" onBack={() => {}}><Row gap="sm"><Badge label="Beachfront" /><Rating value={4.9} count={212} /></Row></Hero>
      <Row gap="md" align="center"><AvatarStack people={[{ name: "Ana Lopez" }, { name: "Ben Ito" }, { name: "Cleo Mars" }, { name: "Dan Wu" }, { name: "Eli Roe" }, { name: "Fay Kim" }]} /><Avatar name="Maya Singh" size={48} /></Row>
    </Screen>
  )
}
`

const SIGNATURE = `import { useState } from "react"
import { Bento, ProgressRing, Screen, SegmentBar, Section, TrendHero, WeekStrip, Wordmark } from "@/kit"

export default function Home() {
  const [day, setDay] = useState(3)
  const days = ["M", "T", "W", "T", "F", "S", "S"].map((label, i) => ({ label, date: 15 + i, done: i < 3 }))
  return (
    <Screen>
      <Wordmark name="Bloom" icon="leaf" size="lg" />
      <WeekStrip days={days} selected={day} onSelect={setDay} />
      <ProgressRing value={0.6} label="3/5" caption="habits today" />
      <TrendHero label="Balance" value="$12,480" delta={4.2} caption="vs last month" series={[8, 9, 7, 10, 12, 11, 13]} seriesLabel="Last 7 weeks" />
      <Section title="This month">
        <SegmentBar total="$1,284" label="Spent" segments={[{ label: "Groceries", value: 420, display: "$420" }, { label: "Dining out", value: 310, display: "$310" }, { label: "Transport", value: 190, display: "$190" }, { label: "Other", value: 364, display: "$364" }]} />
      </Section>
      <Bento items={[{ label: "Day streak", value: 14, caption: "Best: 21", icon: "flame" }, { label: "Workouts", value: 3, icon: "barbell-outline" }, { label: "Minutes", value: 142, icon: "time-outline" }]} />
    </Screen>
  )
}
`

const SCREENS: Record<string, string> = exemplars ? EXEMPLARS : { controls: CONTROLS, media: MEDIA, signature: SIGNATURE }

// Contrasting looks: light + soft, dark + round, a warm editorial light + sharp.
const LOOKS: Record<string, Partial<AppPlan["design"]> & { dark?: boolean }> = {
  "light-soft": {},
  "dark-round": { dark: true, cornerRadius: "round", primaryColor: "#7c5cff" },
  "warm-sharp": { cornerRadius: "sharp", primaryColor: "#c2410c", accentColor: "#0f766e", backgroundColor: "#faf6ef", surfaceColor: "#ffffff", textColor: "#2a211a" },
}
const WIDTHS = exemplars ? [393] : [320, 430]

const base = DEVICES.find((d) => d.id === "iphone-16") ?? DEVICES[0]
mkdirSync(out, { recursive: true })

for (const [look, d] of Object.entries(LOOKS)) {
  const { dark, ...design } = d
  const p: AppPlan = { ...plan, design: { ...plan.design, ...design } }
  const themes = fallbackThemes(p)
  const active = dark ? themes.find((t) => t.mode === "dark") ?? themes[0] : themes[0]
  const files = platformFiles(p, { themes, activeId: active.id, hash: "gallery" }, data)
  for (const width of WIDTHS) {
    const phone: DeviceProfile = { ...base, width, height: 1900 }
    for (const [name, code] of Object.entries(SCREENS)) {
      const ws = { files: { ...files, ...PLATFORM_KIT_FILES, "app/home.tsx": code } }
      const { page, browser } = await openPreview(ws, "app/home.tsx", "ios", phone)
      const file = path.join(out, `${look}-${width}-${name}.png`)
      await page.screenshot({ path: file })
      console.log("wrote", file)
      await browser.close()
    }
  }
}
