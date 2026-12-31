// Hand-made image-led screens: a discovery feed, a photo grid and a list of records.

export const HERO_FEED = `import { useState } from "react"
import { Chip, Hero, HScroll, ListScreen, MediaCard, Rating, Section, Stack, Text } from "@/kit"

type Place = { id: string; name: string; kind: string; area: string; photo: string; rating: number; reviews: number; price: string }
const PLACES: Place[] = [
  { id: "p1", name: "Casa Lumen", kind: "City", area: "Lisbon · Alfama", photo: "", rating: 4.9, reviews: 212, price: "$140" },
  { id: "p2", name: "The Reed House", kind: "Cabins", area: "Copenhagen · Nyhavn", photo: "", rating: 4.7, reviews: 98, price: "$185" },
  { id: "p3", name: "Olive Terrace", kind: "Countryside", area: "Kyoto · Gion", photo: "", rating: 4.8, reviews: 164, price: "$120" },
]
const KINDS = ["All", "Cabins", "City", "Beach", "Countryside"]

export default function Explore() {
  const [kind, setKind] = useState("All")
  const [featured] = PLACES
  const near = PLACES.filter((p) => kind === "All" || p.kind === kind)
  return (
    <ListScreen
      data={near}
      keyExtractor={(p: Place) => p.id}
      itemGap="xl"
      renderItem={(p: Place) => <MediaCard title={p.name} subtitle={p.area} image={p.photo} overlay={p.price} meta={<Rating value={p.rating} count={p.reviews} />} onPress={() => {}} />}
      ListHeaderComponent={
        <Stack gap="lg">
          <Text variant="largeTitle">Explore</Text>
          <Hero title={featured.name} subtitle={featured.area} image={featured.photo} onPress={() => {}}><Rating value={featured.rating} count={featured.reviews} /></Hero>
          <Section title="Weekend escapes" action={{ label: "See all", onPress: () => {} }}>
            <HScroll>{PLACES.map((p) => <MediaCard key={p.id} width="70%" title={p.name} subtitle={p.area} image={p.photo} meta={<Rating value={p.rating} />} onPress={() => {}} />)}</HScroll>
          </Section>
          <Text variant="title">Near you</Text>
          <HScroll>{KINDS.map((k) => <Chip key={k} label={k} selected={k === kind} onPress={() => setKind(k)} />)}</HScroll>
        </Stack>
      }
      empty={{ title: "None near you", message: "Try another kind of place.", icon: "map-outline" }}
    />
  )
}
`

export const PHOTO_GRID = `import { useState } from "react"
import { Chip, HScroll, ListScreen, MediaCard, SearchField, Text } from "@/kit"

type Listing = { id: string; title: string; category: string; condition: string; price: number; photo: string; saved: boolean }
const LISTINGS: Listing[] = [
  { id: "l1", title: "Oak three-seat sofa", category: "Sofas", condition: "Good · 2.1 km", price: 420, photo: "", saved: false },
  { id: "l2", title: "Walnut dining table", category: "Tables", condition: "Like new · 0.8 km", price: 310, photo: "", saved: true },
  { id: "l3", title: "Rattan lounge chair", category: "Chairs", condition: "Fair · 3.4 km", price: 85, photo: "", saved: false },
  { id: "l4", title: "Brass floor lamp", category: "Lighting", condition: "Good · 1.2 km", price: 60, photo: "", saved: false },
]
const CATEGORIES = ["All", "Sofas", "Tables", "Chairs", "Lighting"]

export default function Browse() {
  const [q, setQ] = useState("")
  const [cat, setCat] = useState("All")
  return (
    <ListScreen
      numColumns="auto"
      minTileWidth={150}
      data={LISTINGS.filter((l) => (cat === "All" || l.category === cat) && l.title.toLowerCase().includes(q.toLowerCase()))}
      keyExtractor={(l: Listing) => l.id}
      header={
        <>
          <Text variant="largeTitle">Browse</Text>
          <SearchField value={q} onChangeText={setQ} placeholder="Search furniture" />
          <HScroll>{CATEGORIES.map((c) => <Chip key={c} label={c} selected={c === cat} onPress={() => setCat(c)} />)}</HScroll>
        </>
      }
      renderItem={(l: Listing) => <MediaCard title={l.title} subtitle={l.condition} image={l.photo} icon="bed-outline" overlay={"$" + l.price} aspectRatio={4 / 5} favorite={l.saved} onToggleFavorite={() => {}} onPress={() => {}} />}
      empty={{ title: "Nothing matches", message: "Try another word or category.", icon: "search-outline" }}
      fab={{ icon: "add", label: "Sell an item", text: "Sell", onPress: () => {} }}
    />
  )
}
`

export const RICH_LIST = `import { useState } from "react"
import { Avatar, Badge, Chip, HScroll, ListItem, ListScreen, Row, SearchField, Text } from "@/kit"

type Client = { id: string; name: string; next: string; status: "Booked" | "New" | "Overdue"; spent: string }
const CLIENTS: Client[] = [
  { id: "c1", name: "Ana Lopez", next: "Cut & colour · Fri 10:30", status: "Booked", spent: "$1,240" },
  { id: "c2", name: "Ben Ito", next: "First visit · Sat 14:00", status: "New", spent: "$0" },
  { id: "c3", name: "Cleo Marsh", next: "Due for a trim since 2 Dec", status: "Overdue", spent: "$860" },
]
const TONE = { Booked: "primary", New: "success", Overdue: "warning" } as const

export default function Clients() {
  const [q, setQ] = useState("")
  const [status, setStatus] = useState<"All" | Client["status"]>("All")
  const shown = CLIENTS.filter((c) => (status === "All" || c.status === status) && c.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <ListScreen
      data={shown}
      keyExtractor={(c: Client) => c.id}
      header={
        <>
          <Text variant="largeTitle">Clients</Text>
          <SearchField value={q} onChangeText={setQ} placeholder="Search clients" />
          <HScroll>{(["All", "Booked", "New", "Overdue"] as const).map((s) => <Chip key={s} label={s} selected={s === status} onPress={() => setStatus(s)} />)}</HScroll>
        </>
      }
      renderItem={(c: Client) => (
        <ListItem
          title={c.name}
          subtitle={c.next}
          leading={<Avatar name={c.name} size={44} />}
          trailing={<Row gap="sm" align="center"><Badge label={c.status} tone={TONE[c.status]} /></Row>}
          onPress={() => {}}
        />
      )}
      empty={{ title: "No clients yet", message: "Clients appear here after their first booking.", icon: "people-outline" }}
    />
  )
}
`
