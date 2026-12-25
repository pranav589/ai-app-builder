// Hand-made detail and profile screens.

export const DETAIL = `import { AvatarStack, Badge, Hero, PriceTag, Rating, Row, Screen, Section, StickyCTA, Text } from "@/kit"

const STAY = { name: "Casa Lumen", area: "Alfama, Lisbon", photo: "", rating: 4.9, reviews: 212, price: 140, about: "A sunlit two-bedroom flat on a quiet stepped street, ten minutes' walk from the river. Tiled floors, a terrace with a view over the rooftops, and a kitchen stocked for slow breakfasts." }
const GUESTS = [{ name: "Ana Lopez" }, { name: "Ben Ito" }, { name: "Cleo Marsh" }, { name: "Dan Wu" }, { name: "Eli Roe" }]

export default function StayDetail() {
  return (
    <Screen footer={<StickyCTA label="Reserve" onPress={() => {}} leading={<PriceTag amount={STAY.price} prefix="$" unit="night" />} />}>
      <Hero image={STAY.photo} rounded={false} onBack={() => {}} />
      <Text variant="largeTitle">{STAY.name}</Text>
      <Row gap="md" align="center" wrap>
        <Rating value={STAY.rating} count={STAY.reviews} />
        <Text variant="callout" tone="muted">{STAY.area}</Text>
        <Badge label="Superhost" />
      </Row>
      <Section title="About this place">
        <Text variant="body">{STAY.about}</Text>
      </Section>
      <Section title="Recent guests">
        <Row gap="md" align="center"><AvatarStack people={GUESTS} /><Text variant="callout" tone="muted">stayed this month</Text></Row>
      </Section>
    </Screen>
  )
}
`

export const PROFILE = `import { Avatar, Card, Icon, ListItem, Row, Screen, Section, Stack, Stat, Text } from "@/kit"

export default function Profile() {
  return (
    <Screen>
      <Stack gap="md" align="center">
        <Avatar name="Maya Singh" size={88} />
        <Stack gap="xs" align="center">
          <Text variant="title">Maya Singh</Text>
          <Text variant="callout" tone="muted">Home cook · Bristol</Text>
        </Stack>
      </Stack>
      <Card>
        <Row justify="between">
          <Stat label="Recipes" value={48} />
          <Stat label="Cooked" value={312} />
          <Stat label="Followers" value="1.2k" />
        </Row>
      </Card>
      <Section title="Library">
        <Card padding="sm">
          <ListItem title="Saved recipes" subtitle="23 saved" leading={<Icon name="bookmark-outline" tone="primary" />} onPress={() => {}} />
          <ListItem title="Shopping list" subtitle="9 items" leading={<Icon name="cart-outline" tone="primary" />} onPress={() => {}} />
        </Card>
      </Section>
    </Screen>
  )
}
`
