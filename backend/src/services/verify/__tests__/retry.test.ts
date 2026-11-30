import { describe, expect, it } from "vitest"

import { isGatewayError, looksLikeCutoff, retryDelayMs } from "../retry"

describe("isGatewayError", () => {
  it("recognizes 5xx and 429 by status or by message, and dropped connections", () => {
    expect(isGatewayError(Object.assign(new Error("boom"), { status: 502 }))).toBe(true)
    expect(isGatewayError(Object.assign(new Error("slow down"), { status: 429 }))).toBe(true)
    expect(isGatewayError(new Error("500 Internal Server Error"))).toBe(true)
    expect(isGatewayError(new Error("Connection error."))).toBe(true)
  })

  it("does not treat a rejected request or an unrelated failure as a gateway error", () => {
    expect(isGatewayError(Object.assign(new Error("bad"), { status: 400 }))).toBe(false)
    expect(isGatewayError(new Error("401 Unauthorized"))).toBe(false)
    expect(isGatewayError(new Error("Unexpected token"))).toBe(false)
  })
})

describe("retryDelayMs", () => {
  it("waits longer, and tries more times, for a gateway outage", () => {
    const outage = new Error("500 Internal Server Error")
    expect([1, 2, 3, 4].map((a) => retryDelayMs(a, outage))).toEqual([3000, 10000, 30000, null])
  })

  it("keeps two quick retries for anything else", () => {
    const other = new Error("Unexpected token")
    expect([1, 2, 3].map((a) => retryDelayMs(a, other))).toEqual([1000, 2000, null])
  })
})

describe("looksLikeCutoff", () => {
  const err500 = new Error("500 Internal Server Error")

  it("is a 5xx that arrives near the gateway's 30s limit", () => {
    expect(looksLikeCutoff(err500, 30_000)).toBe(true)
    expect(looksLikeCutoff(err500, 26_000)).toBe(true)
    expect(looksLikeCutoff(Object.assign(new Error("boom"), { status: 502 }), 31_000)).toBe(true)
    // The SDK client retries once itself, so a failed call often reports two cut-off requests.
    expect(looksLikeCutoff(err500, 62_000)).toBe(true)
  })

  it("is not a quick failure, a very slow one, a rate limit or a rejected request", () => {
    expect(looksLikeCutoff(err500, 2_000)).toBe(false)
    expect(looksLikeCutoff(err500, 120_000)).toBe(false)
    expect(looksLikeCutoff(Object.assign(new Error("slow down"), { status: 429 }), 30_000)).toBe(false)
    expect(looksLikeCutoff(Object.assign(new Error("bad"), { status: 400 }), 30_000)).toBe(false)
  })
})
