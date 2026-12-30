import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const original = { node: process.env.NODE_ENV, frontend: process.env.FRONTEND_URL, app: process.env.NEXT_PUBLIC_APP_URL }

async function load(nodeEnv: string) {
  vi.resetModules()
  process.env.NODE_ENV = nodeEnv
  process.env.FRONTEND_URL = "https://example.com/"
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com/"
  return import("../origin")
}

beforeEach(() => vi.resetModules())
afterEach(() => {
  process.env.NODE_ENV = original.node
  if (original.frontend === undefined) delete process.env.FRONTEND_URL
  else process.env.FRONTEND_URL = original.frontend
  if (original.app === undefined) delete process.env.NEXT_PUBLIC_APP_URL
  else process.env.NEXT_PUBLIC_APP_URL = original.app
})

describe("isAllowedOrigin in production", () => {
  it("trusts the site, its older app address and nothing that merely looks local", async () => {
    const { isAllowedOrigin } = await load("production")
    expect(isAllowedOrigin("https://example.com")).toBe(true)
    expect(isAllowedOrigin("https://app.example.com")).toBe(true)
    for (const origin of [
      "http://10.evil.com",
      "http://192.168.evil.com",
      "http://10.0.0.5",
      "http://192.168.1.20",
      "https://evil.local",
      "https://app.example.com.evil.com",
      "https://evil.com",
      "https://other.example.com",
    ]) {
      expect(isAllowedOrigin(origin), origin).toBe(false)
    }
  })
})

describe("isAllowedOrigin outside production", () => {
  it("allows any origin so LAN dev setups keep working", async () => {
    const { isAllowedOrigin } = await load("development")
    expect(isAllowedOrigin("http://192.168.1.20:3000")).toBe(true)
  })
})
