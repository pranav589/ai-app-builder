import { describe, expect, it } from "vitest"
import { allowReport } from "../monitoring"
import { shouldAlert } from "../spend-alert"
import { isLowMemory, memoryLine } from "../memory-watch"

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

describe("shouldAlert", () => {
  it("stays quiet at or under the limit", () => {
    expect(shouldAlert(100, 100, null, 0)).toBe(false)
    expect(shouldAlert(50, 100, null, 0)).toBe(false)
  })

  it("alerts the first time the limit is crossed, then not again within a day", () => {
    expect(shouldAlert(101, 100, null, 0)).toBe(true)
    expect(shouldAlert(500, 100, 1000, 1000 + DAY - 1)).toBe(false)
    expect(shouldAlert(500, 100, 1000, 1000 + DAY)).toBe(true)
  })

  it("is off when no limit is set", () => {
    expect(shouldAlert(1e9, 0, null, 0)).toBe(false)
    expect(shouldAlert(1e9, Number.NaN, null, 0)).toBe(false)
  })
})

describe("allowReport", () => {
  it("lets one error through 5 times an hour, then drops repeats", () => {
    const sent = Array.from({ length: 8 }, (_, i) => allowReport("Error:boom", i * 1000))
    expect(sent.filter(Boolean)).toHaveLength(5)
  })

  it("starts counting again after an hour and counts each error on its own", () => {
    for (let i = 0; i < 6; i++) allowReport("Error:loop", 0)
    expect(allowReport("Error:loop", HOUR)).toBe(true)
    expect(allowReport("Error:other", 0)).toBe(true)
  })
})

describe("memory watch", () => {
  it("flags low free memory and stays quiet above the threshold", () => {
    expect(isLowMemory(299)).toBe(true)
    expect(isLowMemory(300)).toBe(false)
    expect(isLowMemory(4000)).toBe(false)
  })

  it("logs one line with everything needed to see what holds the memory", () => {
    const verify = { running: 1, finished: 7, p90Ms: 12_340, maxMs: 20_000 }
    const modelCalls = { running: 5, waiting: 1 }
    expect(memoryLine({ rssMb: 512, freeMb: 1800, runsRunning: 2, runsWaiting: 0, runCap: 6, modelCalls, verify })).toBe(
      "[mem] api rss=512MB free=1800MB runs=2 running, 0 waiting cap=6 ai=5 running, 1 waiting verify=1 running, 7/min p90=12.3s max=20.0s"
    )
  })
})
