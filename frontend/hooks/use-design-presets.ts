import { useQuery } from "@tanstack/react-query"
import type { DesignPreset } from "@app/shared/agent/design-presets/types"

export type PresetOption = DesignPreset & { swatches: string[] }

/**
 * The ten design presets, loaded on first use: together they are ~340KB of
 * markdown, which the home page shouldn't ship until someone opens the picker.
 * Everything that needs the markdown must come through here, never a static import.
 */
export function useDesignPresets(enabled = true) {
  return useQuery({
    queryKey: ["design-presets"],
    queryFn: async (): Promise<PresetOption[]> => {
      const { DESIGN_PRESETS, presetSwatches } = await import("@app/shared/agent/design-presets")
      return DESIGN_PRESETS.map((p) => ({ ...p, swatches: presetSwatches(p) }))
    },
    enabled,
    staleTime: Infinity,
  })
}
