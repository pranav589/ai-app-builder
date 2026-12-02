import { describe, expect, it } from "vitest"
import { DESIGN_PRESETS } from "@app/shared/agent/design-presets"
import { DESIGN_PICKER_INSTRUCTIONS } from "@/lib/agent/prompts"
import { toolCallsToDesignPreset } from "@/lib/agent/tools"
import type { ToolCallLog } from "@/lib/verify/tools"

describe("design picker", () => {
  it("offers the model every preset by id", () => {
    for (const p of DESIGN_PRESETS) expect(DESIGN_PICKER_INSTRUCTIONS).toContain(`- ${p.id} (${p.mode}):`)
  })

  it("resolves a pick_design call to its preset", () => {
    const log: ToolCallLog = [{ name: "pick_design", args: { preset: "volt-track" } }]
    expect(toolCallsToDesignPreset(log)?.id).toBe("volt-track")
  })

  it("falls back to the default design (null) for no call or an unknown preset", () => {
    expect(toolCallsToDesignPreset([])).toBeNull()
    expect(toolCallsToDesignPreset([{ name: "pick_design", args: { preset: "nope" } }])).toBeNull()
    expect(toolCallsToDesignPreset([{ name: "pick_design", args: {} }])).toBeNull()
  })
})
