import { describe, expect, it } from "vitest"
import { backendFeatures, NO_BACKEND_FEATURES, PROVIDER_CLIENT_PATHS, providerInfo, RESERVED_KEY_PREFIXES } from "@app/shared/app-backend/providers"
import { isPlatformOwned } from "@app/shared/verify/ownership"

describe("backendFeatures", () => {
  it("are the provider's only for an app that talks to it directly", () => {
    expect(backendFeatures({ provider: "supabase", direct: true })).toEqual(providerInfo("supabase").features)
    expect(backendFeatures({ provider: "supabase" })).toEqual(NO_BACKEND_FEATURES)
    expect(backendFeatures({ provider: "local" })).toEqual(NO_BACKEND_FEATURES)
  })
})

describe("provider contract", () => {
  it("reserves every provider's key prefixes and owns its client files", () => {
    expect(RESERVED_KEY_PREFIXES).toContain("SUPABASE_")
    for (const path of PROVIDER_CLIENT_PATHS) expect(isPlatformOwned(path)).toBe(true)
  })
})
