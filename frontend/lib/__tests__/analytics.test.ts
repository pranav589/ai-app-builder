import { describe, expect, it } from "vitest"
import { publicPageUrl } from "../analytics"

const site = "https://tendril.co.in"

describe("publicPageUrl", () => {
  it("reports public pages, keeping only campaign tags", () => {
    expect(publicPageUrl(`${site}/pricing?utm_source=x&code=secret#access_token=t`)).toBe(`${site}/pricing?utm_source=x`)
    expect(publicPageUrl(`${site}/?code=secret`)).toBe(`${site}/`)
    expect(publicPageUrl(`${site}/p/template-roast`)).toBe(`${site}/p/template-roast`)
  })

  it.each(["/workspace/proj-1", "/admin/traces", "/auth/callback?code=secret", "/auth/reset", "/credits", "/integrations", "/p/someones-app"])("reports nothing for %s", (path) => {
    expect(publicPageUrl(`${site}${path}`)).toBeNull()
  })
})
