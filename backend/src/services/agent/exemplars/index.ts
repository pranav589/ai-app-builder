import type { LayoutArchetype } from "@app/shared/agent/design"
import { BENTO_DASHBOARD, RING_DASHBOARD, TREND_DASHBOARD } from "./dashboards"
import { DETAIL, PROFILE } from "./details"
import { HERO_FEED, PHOTO_GRID, RICH_LIST } from "./feeds"
import { FORM, SETTINGS, WELCOME } from "./forms"

/**
 * Hand-made screens at the craft bar we want, one per layout (three for dashboards, picked by the focal pattern the
 * app's signature names), given to the screen coder as an example of quality, not of content. Each is type-checked and
 * mounted against the real kit in __tests__/exemplars.test.ts, so a kit change can't leave a broken example behind.
 */
export const EXEMPLARS: Record<string, string> = {
  "dashboard-ring": RING_DASHBOARD,
  "dashboard-trend": TREND_DASHBOARD,
  "dashboard-bento": BENTO_DASHBOARD,
  "hero-feed": HERO_FEED,
  grid: PHOTO_GRID,
  list: RICH_LIST,
  detail: DETAIL,
  profile: PROFILE,
  form: FORM,
  settings: SETTINGS,
  onboarding: WELCOME,
}

const DASHBOARD_BY_PATTERN: [RegExp, string][] = [
  [/ProgressRing|WeekStrip/, "dashboard-ring"],
  [/TrendHero|SegmentBar/, "dashboard-trend"],
]

function pick(layout: LayoutArchetype | undefined, signature: string, screenId: string): string | undefined {
  // A sign-in screen is planned under several layouts; it always gets the welcome example.
  if (/sign-?in|log-?in|sign-?up|welcome/.test(screenId)) return EXEMPLARS.onboarding
  if (layout === "dashboard") return EXEMPLARS[DASHBOARD_BY_PATTERN.find(([re]) => re.test(signature))?.[1] ?? "dashboard-bento"]
  return layout ? EXEMPLARS[layout] : undefined
}

/**
 * Blanks the example's own copy before it goes into a prompt: in the 2026-12-23 eval Haiku reused the welcome
 * example's app name and headline word for word for a furniture marketplace. Sentences in a Text (four words or more) and the
 * Wordmark's name become placeholders; short labels ("Sign in", "See all") stay, since those are fine to share.
 */
export function blankCopy(code: string): string {
  return code
    .replace(/<Wordmark name="[^"]*"/g, '<Wordmark name="{app name}"')
    .replace(/(<Text\b[^>]*>)[^<>{}\n]*\S(?:\s+[^\s<>{}]+){3,}[^<>{}\n]*(<\/Text>)/g, "$1{copy}$2")
}

/** The example screen for a screen of this layout, with its copy blanked, or none for a layout without one (chat, search...). */
export function exemplarFor(layout: LayoutArchetype | undefined, signature = "", screenId = ""): string | undefined {
  const code = pick(layout, signature, screenId)
  return code && blankCopy(code)
}
