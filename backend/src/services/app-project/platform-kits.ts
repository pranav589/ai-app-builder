// The platform's own source modules that generated code imports but never
// writes: the component kit (@/kit), the motion kit (@/motion) and the animation
// module (@/animation, the one optional of them: prune.ts drops it from a project that doesn't import it). Builds,
// edits and canvas edits all add them through here, so a fix to either kit
// reaches every project the same way.

import { FONTS_PATH, fontsSource } from "@app/shared/app-project/fonts"
import { PUSH_PATH } from "@app/shared/app-project/notifications"
import { ANIMATION_PATH, ANIMATION_SOURCE } from "./animation"
import { FORMAT_PATH, FORMAT_SOURCE } from "./format"
import { KIT_PATH, KIT_SOURCE } from "./kit"
import { MEDIA_PATH, MEDIA_SOURCE } from "./kit-media"
import { LIVE_FEED_PATH, LIVE_FEED_SOURCE } from "./live-feed"
import { MAP_PATH, MAP_SOURCE } from "./map"
import { NET_PATH, NET_SOURCE } from "./kit-net"
import { SIGNATURE_PATH, SIGNATURE_SOURCE } from "./kit-signature"
import { STYLE_PATH, STYLE_SOURCE } from "./kit-style"
import { TOKENS_PATH, TOKENS_SOURCE } from "./kit-tokens"
import { NOTIFICATIONS_PATH, NOTIFICATIONS_SOURCE } from "./notifications"
import { PUSH_SOURCE } from "./push"
import { MOTION_LEVEL_PATH, MOTION_PATH, MOTION_SOURCE, motionLevelSource } from "./motion"
import { themeDevice } from "./templates"
import { TOAST_PATH, TOAST_SOURCE } from "./toast"

/** The kits' constant source files (the component kit is split across kit/index, kit/media, kit/signature, kit/tokens and kit/net), by project path. */
export const PLATFORM_KIT_FILES: Record<string, string> = {
  [KIT_PATH]: KIT_SOURCE,
  [MEDIA_PATH]: MEDIA_SOURCE,
  [SIGNATURE_PATH]: SIGNATURE_SOURCE,
  [TOKENS_PATH]: TOKENS_SOURCE,
  [NET_PATH]: NET_SOURCE,
  [MOTION_PATH]: MOTION_SOURCE,
  [ANIMATION_PATH]: ANIMATION_SOURCE,
  [TOAST_PATH]: TOAST_SOURCE,
  [FORMAT_PATH]: FORMAT_SOURCE,
  [NOTIFICATIONS_PATH]: NOTIFICATIONS_SOURCE,
  [PUSH_PATH]: PUSH_SOURCE,
  [LIVE_FEED_PATH]: LIVE_FEED_SOURCE,
  [MAP_PATH]: MAP_SOURCE,
}

const THEME_PATH = "theme/index.tsx"

/**
 * The kit files a stored project is missing or holds a stale copy of. Edit
 * paths read files as persisted and don't go through a full build, so a
 * project built before a kit fix (or before the motion kit existed) would
 * otherwise keep the old copy. The motion level is per-project, so it's
 * only added when absent, never overwritten; so are the style file (kit/style.ts, which the app owns) and the font module, which names
 * the app's chosen pairing (an older project gets the system font). The theme module keeps its storage key, which
 * names the app: with another one, people would lose the theme they picked.
 */
export function platformKitUpdates(files: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [path, source] of Object.entries(PLATFORM_KIT_FILES)) if (files[path] !== source) out[path] = source
  if (!(MOTION_LEVEL_PATH in files)) out[MOTION_LEVEL_PATH] = motionLevelSource("subtle")
  // The app's own look: written once, then only the app (through an edit) changes it.
  if (!(STYLE_PATH in files)) out[STYLE_PATH] = STYLE_SOURCE
  if (!(FONTS_PATH in files)) out[FONTS_PATH] = fontsSource()
  const themeSlug = /^const KEY = "app:(.*):theme"$/m.exec(files[THEME_PATH] ?? "")?.[1]
  if (themeSlug !== undefined && files[THEME_PATH] !== themeDevice(themeSlug)) out[THEME_PATH] = themeDevice(themeSlug)
  return out
}

/** The "// #region props" .. "// #endregion props" slice of a kit's source, given to the coder verbatim as its prop reference. */
function propsReference(source: string): string {
  const m = /\/\/ #region props\n([\s\S]*?)\/\/ #endregion props/.exec(source)
  if (!m) throw new Error("Kit source has no // #region props .. // #endregion props block")
  return m[1].trimEnd()
}

/** Every named export a kit's source defines (components, hooks and types). */
const exportsOf = (source: string) => [...source.matchAll(/^export\s+(?:async\s+)?(?:function|type|const)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1])

// "@/kit" re-exports the media components and the tokens, so the coder sees one kit.
export const KIT_PROPS_REFERENCE = [KIT_SOURCE, MEDIA_SOURCE, SIGNATURE_SOURCE, TOKENS_SOURCE].map(propsReference).join("\n")
export const KIT_EXPORTS = [KIT_SOURCE, MEDIA_SOURCE, SIGNATURE_SOURCE, TOKENS_SOURCE].flatMap(exportsOf)
export const MOTION_PROPS_REFERENCE = propsReference(MOTION_SOURCE)
export const MOTION_EXPORTS = exportsOf(MOTION_SOURCE)
export const ANIMATION_PROPS_REFERENCE = propsReference(ANIMATION_SOURCE)
export const ANIMATION_EXPORTS = exportsOf(ANIMATION_SOURCE)
export const NOTIFICATIONS_PROPS_REFERENCE = propsReference(NOTIFICATIONS_SOURCE)
export const LIVE_FEED_REFERENCE = propsReference(LIVE_FEED_SOURCE)
export const MAP_PROPS_REFERENCE = propsReference(MAP_SOURCE)
export const NOTIFICATIONS_EXPORTS = exportsOf(NOTIFICATIONS_SOURCE)
// Its props region holds the helpers' bodies too: the coder gets their doc comments and signatures only.
export const FORMAT_REFERENCE = propsReference(FORMAT_SOURCE)
  .split("\n")
  .filter((line) => /^(\/\*\*|export )/.test(line))
  .map((line) => line.replace(/ \{$/, ""))
  .join("\n")
export const FORMAT_EXPORTS = exportsOf(FORMAT_SOURCE)
