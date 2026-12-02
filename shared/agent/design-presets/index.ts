import { cinemaNoir } from "./cinema-noir"
import { sunriseCoral } from "./sunrise-coral"
import { inkAndPaper } from "./ink-and-paper"
import { terracottaTable } from "./terracotta-table"
import { cobaltLedger } from "./cobalt-ledger"
import { auroraFrost } from "./aurora-frost"
import { violetOrbit } from "./violet-orbit"
import { voltTrack } from "./volt-track"
import { skylineMist } from "./skyline-mist"
import type { DesignPreset } from "./types"
import { sandstoneAtelier } from "./sandstone-atelier"

export type { DesignPreset } from "./types"

export const DESIGN_PRESETS: readonly DesignPreset[] = [
  cinemaNoir,
  auroraFrost,
  violetOrbit,
  cobaltLedger,
  voltTrack,
  skylineMist,
  sandstoneAtelier,
  terracottaTable,
  inkAndPaper,
  sunriseCoral,
]

export const getDesignPreset = (id: string) => DESIGN_PRESETS.find((p) => p.id === id)

const colorToken = (md: string, key: string) => new RegExp(`^  ${key}: "(#[0-9A-Fa-f]{6})"`, "m").exec(md)?.[1]

/** Page, card and accent colors read from a preset's front matter, for previewing it. */
export function presetSwatches(preset: DesignPreset): [page: string, card: string, accent: string] {
  const surface = colorToken(preset.md, "surface") ?? "#FFFFFF"
  return [
    colorToken(preset.md, "background") ?? surface,
    colorToken(preset.md, "surface-alt") ?? surface,
    colorToken(preset.md, "primary") ?? surface,
  ]
}
