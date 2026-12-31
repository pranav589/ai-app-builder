// Hand-made form, settings and welcome (sign-in / onboarding) screens.

export const FORM = `import { useState } from "react"
import { Button, Card, IconButton, Row, Screen, Stack, Text, TextField, Toggle } from "@/kit"

export default function NewExpense() {
  const [title, setTitle] = useState("")
  const [amount, setAmount] = useState("")
  const [split, setSplit] = useState(true)
  const share = (Number(amount) || 0) / (split ? 4 : 1)
  const valid = title.trim().length > 0 && Number(amount) > 0
  return (
    <Screen
      header={<Row justify="between" align="center"><Text variant="heading">New expense</Text><IconButton icon="close" label="Close" onPress={() => {}} /></Row>}
      footer={<Button label="Add expense" fullWidth disabled={!valid} onPress={() => {}} />}
    >
      <Text variant="callout" tone="muted">Everyone in Flat 4B sees this right away.</Text>
      <Card>
        <Stack gap="md">
          <TextField label="What was it for?" value={title} onChangeText={setTitle} placeholder="Weekly groceries" />
          <TextField label="Amount" value={amount} onChangeText={setAmount} placeholder="0.00" keyboard="number" />
        </Stack>
      </Card>
      <Card>
        <Toggle label="Split equally" description={split ? "4 people, $" + share.toFixed(2) + " each" : "You pay all of it, $" + share.toFixed(2)} value={split} onValueChange={setSplit} />
      </Card>
    </Screen>
  )
}
`

export const SETTINGS = `import { Avatar, Card, Chip, Icon, ListItem, Row, Screen, Section, Stack, Text, Toggle } from "@/kit"
import { useSettings } from "@/hooks/useSettings"

export default function Settings() {
  const { settings, set } = useSettings()
  return (
    <Screen>
      <Text variant="largeTitle">Settings</Text>
      <Card onPress={() => {}}>
        <Row gap="md" align="center">
          <Avatar name="Maya Singh" size={52} />
          <Stack gap="xs"><Text variant="heading">Maya Singh</Text><Text variant="callout" tone="muted">maya@example.com</Text></Stack>
        </Row>
      </Card>
      <Section title="Preferences">
        <Card>
          <Stack gap="md">
            <Toggle label="Show completed tasks" description="Keep finished tasks at the bottom of each list" value={settings.showDone} onValueChange={(showDone) => set({ showDone })} />
            <Row justify="between" align="center">
              <Text>Distances</Text>
              <Row gap="sm">{["km", "miles"].map((u) => <Chip key={u} label={u} selected={settings.distanceUnit === u} onPress={() => set({ distanceUnit: u })} />)}</Row>
            </Row>
          </Stack>
        </Card>
      </Section>
      <Section title="App">
        <Card padding="sm">
          <ListItem title="Help and feedback" leading={<Icon name="chatbubble-ellipses-outline" tone="primary" />} onPress={() => {}} />
        </Card>
      </Section>
    </Screen>
  )
}
`

export const WELCOME = `import { useState } from "react"
import { Button, Screen, Stack, Text, TextField, Wordmark } from "@/kit"

export default function SignIn() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  return (
    <Screen footer={<Stack gap="sm"><Button label="Sign in" fullWidth disabled={!email || !password} onPress={() => {}} /><Button label="Create an account" variant="ghost" fullWidth onPress={() => {}} /></Stack>}>
      <Wordmark name="Second Nest" icon="home" size="lg" />
      <Stack gap="sm">
        <Text variant="largeTitle">Furniture with a past, for homes with a future.</Text>
        <Text variant="body" tone="muted">Sign in to message sellers and list your own pieces.</Text>
      </Stack>
      <Stack gap="md">
        <TextField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboard="email" />
        <TextField label="Password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" />
      </Stack>
    </Screen>
  )
}
`
