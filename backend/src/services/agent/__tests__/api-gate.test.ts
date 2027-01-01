import { describe, expect, it } from "vitest"

import { isApiQuestion } from "../api-gate"

describe("isApiQuestion", () => {
  it("recognises the planner asking whether the person has an API", () => {
    expect(isApiQuestion("A Pokedex works best with live data. Do you have a public HTTPS API you want to use? If not, I'll use sample data.")).toBe(true)
    expect(isApiQuestion("Do you have an API for this?")).toBe(true)
  })

  it("recognises a question that gives an address without calling it an API", () => {
    expect(isApiQuestion("I'd use Binance's public market feed, wss://data-stream.binance.vision/ws/btcusdt@miniTicker. Can I use this feed for prices?")).toBe(true)
  })

  it("does not take a statement, or an unrelated question, for it", () => {
    expect(isApiQuestion("Your API returns temperature and wind, so I'll plan around those.")).toBe(false)
    expect(isApiQuestion("Should the habits repeat weekly or daily?")).toBe(false)
    expect(isApiQuestion("Here's the plan for your app.")).toBe(false)
  })
})
