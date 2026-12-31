// The art-direction vocabulary the planner picks from and the screen coder is
// told to follow. Kept as data so the planner schema, the plan validator and
// the prompts can't drift apart.

import { FONT_PAIRINGS, fontPairingName, type FontPairingId } from "@app/shared/app-project/fonts"

export const LAYOUT_ARCHETYPES = {
  "hero-feed": "A large hero or featured card first, then horizontal carousels and image-led cards grouped under section headers (discovery, home, explore).",
  detail: "A full-bleed image or gradient header with the title overlapping it, key facts in a tidy row, then sections, with a sticky bottom call-to-action bar.",
  dashboard: "A greeting, then the app's one focal pattern (the plan's signature: StatHero, ProgressRing, TrendHero, WeekStrip, SegmentBar or Bento) carrying the headline figure, at most one supporting block, then a short recent-activity list whose rows open their detail screens.",
  list: "A large title, a search field and a row of filter chips pinned at the top, then rich rows (leading image or icon tile, two text lines, trailing meta) as the only thing that scrolls.",
  form: "A short intro line, grouped fields in surface cards with clear labels and inline validation, one primary button pinned to the bottom.",
  settings: "A profile summary header, then iOS-style grouped inset lists with icon tiles, toggles and chevrons.",
  onboarding: "Full-screen, one idea per step: a big gradient or image area, a bold headline, one line of support text, a primary button and page dots.",
  profile: "A centred avatar with name and meta, a stat strip, then segmented content (posts, saved, about).",
  chat: "A conversation: a header with back button, avatar and name; message bubbles with the newest at the bottom; a composer pinned above the keyboard.",
  grid: "A title and filter chips pinned at the top, then a two-column grid of photo tiles that is the only thing that scrolls (gallery, shop, collection).",
  "sectioned-list": "Records grouped under sticky headings (by day, category or status), scrolling under a pinned title.",
  search: "A search field pinned at the top, recent searches or suggestions before typing, then results as rows.",
  "full-bleed": "One edge-to-edge image or visual filling the screen, a few floating controls on it and one primary action pinned at the bottom (a viewer, a player, a camera-style screen).",
} as const

export type LayoutArchetype = keyof typeof LAYOUT_ARCHETYPES

/**
 * How to build each archetype from the kit's screen anatomy (fixed header, one scrolling body, fixed footer, floating fab/dock), given to the screen coder.
 * Record-typed so a new archetype can't ship without a recipe.
 */
export const LAYOUT_RECIPES: Record<LayoutArchetype, string> = {
  "hero-feed": `<ListScreen data={feed} keyExtractor renderItem={(p) => <MediaCard .../>} loading={isLoading} ListHeaderComponent={<Stack gap="lg">{largeTitle, category Chips in an HScroll, a Hero, a carousel Section of MediaCards}</Stack>} />. The hero and carousels scroll away with the feed. A feed that is only a few fixed sections (no collection behind it) is a plain <Screen> with those sections.`,
  detail: `<Screen footer={<StickyCTA label=... leading={<PriceTag/>} onPress=... />}> then Hero (onBack) first, key facts in one Row, Sections. The pinned action is the footer, never a wrapper View. For a bold or expressive motion level: <Screen scroll={false} padded={false} footer=...><ParallaxScroll header={<Hero/>} title=...>sections</ParallaxScroll></Screen>.`,
  dashboard: `<Screen> greeting, the focal pattern the signature names (only one), at most one supporting block, then a short "recent" Section whose rows are items.slice(0, 5).map(...) with a "See all" action. Never the whole collection here.`,
  list: `<ListScreen header={<><Text variant="largeTitle">Title</Text><SearchField value={q} onChangeText={setQ} /><HScroll>{filter Chips}</HScroll></>} data={filtered} keyExtractor renderItem={(r) => <ListItem/MediaCard .../>} loading={isLoading} empty={{ title, message, action }} fab={{ icon: "add", label: "Add", onPress }} />. Title, search and chips are the header, so they never scroll; only the rows scroll, down to the bottom edge. fab only when the screen creates records.`,
  form: `<Screen header={<Row>{back/close IconButton, Text title}</Row>} footer={<Button label="Save" fullWidth onPress=... />}> grouped fields in Cards (TextField, Toggle) in the body. The submit button is the footer, so it stays above the keyboard.`,
  settings: `<Screen> a profile summary, then grouped inset lists (Card rows with Icon tiles, Toggle, chevrons). No header: the largeTitle scrolls with the content.`,
  onboarding: `<Screen scroll={false} footer={<Button label="Continue" fullWidth onPress=... />}> one step per page: a big gradient or image area, a headline, one support line, page dots. The step's button is the footer.`,
  profile: `<ListScreen ListHeaderComponent={<Stack gap="lg">{Avatar, name, stat strip, SegmentedTabs}</Stack>} data={postsOfActiveTab} keyExtractor renderItem=... empty=... />. A profile with no list of records is a plain <Screen>.`,
  chat: `<ListScreen inverted data={messagesNewestFirst} keyExtractor renderItem={(m) => bubble} header={<Row>{back IconButton, Avatar, Text name}</Row>} footer={<Row>{TextInput from react-native (flex 1), send IconButton}</Row>} />. The composer is the footer: it rises with the keyboard. Newest message first in the data, it is drawn at the bottom. Each row itself is drawn the right way up, so what belongs above a message (the day heading over the first message of its day) comes before the bubble in renderItem; the older neighbour is data[index + 1]. Between people, a message is the person's own when m.ownerId === user?.id, never by comparing names.`,
  grid: `<ListScreen numColumns={2} data={items} keyExtractor renderItem={(p) => <MediaCard .../>} header={<><Text variant="largeTitle">Title</Text><HScroll>{filter Chips}</HScroll></>} loading={isLoading} empty=... />. Only the grid scrolls. fab when the screen creates records.`,
  "sectioned-list": `<ListScreen sections={[{ title: "Today", data: todays }, ...]} keyExtractor renderItem=... header={<Text variant="largeTitle">Title</Text>} empty=... />. Build the groups from the records (by day, category or status); empty groups are left out. Headings stick while their rows scroll.`,
  search: `<ListScreen header={<SearchField value={q} onChangeText={setQ} placeholder="Search recipes" />} data={q ? results : recents} keyExtractor renderItem=... empty={{ title: "No results" }} />. Recent searches or suggestions show before the person types.`,
  "full-bleed": `<Screen scroll={false} padded={false} footer={<Button label=... fullWidth onPress=... />}> the visual fills the body (an expo-image Image, flex: 1); floating controls on it use Glass with position "absolute" and top/left/right offsets only (the body already clears the footer).`,
}

export const LAYOUT_ARCHETYPE_IDS = Object.keys(LAYOUT_ARCHETYPES) as [LayoutArchetype, ...LayoutArchetype[]]

export const ELEVATION_LEVELS = ["flat", "soft", "lifted"] as const
export type Elevation = (typeof ELEVATION_LEVELS)[number]

const ELEVATION_HINTS: Record<Elevation, string> = {
  flat: "no shadows; separate surfaces with tone and hairline borders",
  soft: "soft, low-opacity shadows on cards",
  lifted: "pronounced layered shadows on cards and floating controls, so surfaces visibly sit above the background",
}

export type ArtDirection = {
  style: string
  typography: string
  fontPairing?: FontPairingId
  signature?: string
  imagery?: string
  elevation?: Elevation
}

/** The app-wide art direction as prompt lines, shared by every stage that writes UI so they agree. */
export function artDirectionLines(d: ArtDirection): string {
  return [
    `Visual direction: ${d.style}.`,
    `Typography: ${d.typography}.${d.fontPairing ? ` The app's font is applied automatically (${fontPairingName(d.fontPairing)}: ${FONT_PAIRINGS[d.fontPairing].feel}), so lean on weight and size for hierarchy.` : ""}`,
    d.signature ? `Signature motif (use it on every main screen so the app is recognisable): ${d.signature}.` : "",
    d.imagery ? `Imagery style: ${d.imagery}.` : "",
    d.elevation ? `Elevation: ${ELEVATION_HINTS[d.elevation]}.` : "",
  ]
    .filter(Boolean)
    .join("\n")
}
