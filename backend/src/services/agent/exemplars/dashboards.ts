// Hand-made dashboard screens, one per focal pattern, so a dashboard is shown the craft bar for the pattern its app
// leads with instead of all dashboards copying one layout.

export const RING_DASHBOARD = `import { useState } from "react"
import { Icon, IconButton, ListItem, ProgressRing, Screen, Section, Stack, Text, WeekStrip } from "@/kit"

type Habit = { id: string; name: string; detail: string; icon: "water-outline" | "walk-outline" | "book-outline" | "moon-outline"; done: boolean }
const HABITS: Habit[] = [
  { id: "h1", name: "Drink 2 litres of water", detail: "6 of 8 glasses", icon: "water-outline", done: false },
  { id: "h2", name: "Morning walk", detail: "12-day streak", icon: "walk-outline", done: true },
  { id: "h3", name: "Read 20 pages", detail: "Page 148 of 310", icon: "book-outline", done: true },
  { id: "h4", name: "Lights out by 11", detail: "Every night", icon: "moon-outline", done: false },
]
const WEEK = ["M", "T", "W", "T", "F", "S", "S"].map((label, i) => ({ label, date: 15 + i, done: i < 3 }))

export default function Today() {
  const [day, setDay] = useState(3)
  const done = HABITS.filter((h) => h.done).length
  return (
    <Screen>
      <Stack gap="xs">
        <Text variant="caption" tone="muted">Thursday, 18 December</Text>
        <Text variant="largeTitle">Today</Text>
      </Stack>
      <WeekStrip days={WEEK} selected={day} onSelect={setDay} />
      <ProgressRing value={done / HABITS.length} label={done + "/" + HABITS.length} caption="habits done" />
      <Section title="Your habits" action={{ label: "Edit", onPress: () => {} }}>
        {HABITS.map((h) => (
          <ListItem
            key={h.id}
            title={h.name}
            subtitle={h.detail}
            leading={<Icon name={h.icon} tone={h.done ? "primary" : "muted"} />}
            trailing={<IconButton icon={h.done ? "checkmark-circle" : "ellipse-outline"} tone={h.done ? "primary" : "muted"} label={h.done ? "Mark not done" : "Mark done"} onPress={() => {}} />}
          />
        ))}
      </Section>
    </Screen>
  )
}
`

export const TREND_DASHBOARD = `import { Avatar, ListItem, Row, Screen, Section, SegmentBar, Stack, Text, TrendHero } from "@/kit"

type Txn = { id: string; merchant: string; category: string; amount: number; when: string }
const TXNS: Txn[] = [
  { id: "t1", merchant: "Blue Bottle Coffee", category: "Dining", amount: -6.5, when: "Today, 8:42" },
  { id: "t2", merchant: "Salary, Northwind Ltd", category: "Income", amount: 4200, when: "Yesterday" },
  { id: "t3", merchant: "Whole Foods Market", category: "Groceries", amount: -84.12, when: "Mon" },
]
const money = (n: number) => (n < 0 ? "-$" : "+$") + Math.abs(n).toFixed(2)

export default function Home() {
  return (
    <Screen>
      <Row justify="between" align="center">
        <Stack gap="xs">
          <Text variant="caption" tone="muted">Good morning</Text>
          <Text variant="title">Maya</Text>
        </Stack>
        <Avatar name="Maya Singh" size={40} />
      </Row>
      <TrendHero label="Total balance" value="$12,480.20" delta={4.2} caption="Up $503 since November" series={[9.1, 9.8, 9.4, 10.6, 11.2, 11.9, 12.5]} seriesLabel="Last 7 months" />
      <Section title="December spending">
        <SegmentBar
          total="$1,284.60"
          segments={[
            { label: "Groceries", value: 420, display: "$420.00" },
            { label: "Rent share", value: 600, display: "$600.00" },
            { label: "Dining", value: 164.6, display: "$164.60" },
            { label: "Transport", value: 100, display: "$100.00" },
          ]}
        />
      </Section>
      <Section title="Recent" action={{ label: "See all", onPress: () => {} }}>
        {TXNS.map((t) => (
          <ListItem key={t.id} title={t.merchant} subtitle={t.category + " · " + t.when} trailing={<Text variant="label" tone={t.amount > 0 ? "success" : "default"}>{money(t.amount)}</Text>} onPress={() => {}} />
        ))}
      </Section>
    </Screen>
  )
}
`

export const BENTO_DASHBOARD = `import { Badge, Bento, ListItem, Screen, Section, Stack, StatHero, Text } from "@/kit"

type Session = { id: string; name: string; meta: string; pr: boolean }
const SESSIONS: Session[] = [
  { id: "s1", name: "Push day", meta: "Tue · 5 exercises · 52 min", pr: true },
  { id: "s2", name: "Long run", meta: "Sun · 10.4 km · 58 min", pr: false },
  { id: "s3", name: "Pull day", meta: "Fri · 6 exercises · 47 min", pr: false },
]

export default function Week() {
  return (
    <Screen>
      <Stack gap="xs">
        <Text variant="caption" tone="muted">Week of 15 December</Text>
        <Text variant="largeTitle">This week</Text>
      </Stack>
      <StatHero value={9} label="Day streak" caption="Two more for your best yet" icon="flame" days={[true, true, false, true, true, true, true]} />
      <Bento
        items={[
          { label: "Training volume", value: "6,940 kg", caption: "+12% on last week", icon: "barbell-outline" },
          { label: "Sessions", value: 4, icon: "calendar-outline" },
          { label: "Active minutes", value: 214, icon: "time-outline" },
        ]}
      />
      <Section title="Sessions" action={{ label: "See all", onPress: () => {} }}>
        {SESSIONS.map((s) => (
          <ListItem key={s.id} title={s.name} subtitle={s.meta} trailing={s.pr ? <Badge label="New PR" tone="success" /> : undefined} onPress={() => {}} />
        ))}
      </Section>
    </Screen>
  )
}
`
