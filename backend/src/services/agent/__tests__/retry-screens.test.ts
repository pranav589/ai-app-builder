import { describe, expect, it } from "vitest"

import type { GeneratedScreen } from "@app/shared/agent/types"
import { asksForFullRebuild, asksForRetry, failedScreens, gatewayFailedIds } from "../retry-screens"

const screen = (id: string, state: GeneratedScreen["state"], error?: string): GeneratedScreen => ({ id, name: id, state, error })

describe("asksForRetry", () => {
  it.each(["retry", "Retry", "please retry", "try again", "Please try again.", "rebuild", "rebuild the failed screens", "can you retry those", "redo"])("accepts %s", (text) => {
    expect(asksForRetry(text)).toBe(true)
  })

  it.each(["looks good, start building", "retry the whole thing but make the header bigger and add a dark mode with a new palette and different icons everywhere", "add a retry button to the login screen", "why did it fail?", ""])(
    "rejects %s",
    (text) => {
      expect(asksForRetry(text)).toBe(false)
    }
  )
})

describe("asksForFullRebuild", () => {
  it.each(["rebuild the entire app again", "rebuild everything", "redo the whole app", "rebuild the app"])("accepts %s", (text) => {
    expect(asksForFullRebuild(text)).toBe(true)
  })

  it.each(["rebuild", "retry", "rebuild the header", "add a retry button to the app"])("rejects %s", (text) => {
    expect(asksForFullRebuild(text)).toBe(false)
  })
})

describe("failed screens", () => {
  const screens = [
    screen("a", "ready"),
    screen("b", "error", "500 Internal Server Error"),
    screen("c", "error", "Didn't pass the verified engine's checks after 3 repair rounds: tsc"),
    screen("d", "error", "429 Too Many Requests"),
    screen("e", "error"),
  ]

  it("lists every screen in error", () => {
    expect(failedScreens(screens).map((s) => s.id)).toEqual(["b", "c", "d", "e"])
  })

  it("picks out only the ones a gateway outage dropped, not those the verifier rejected", () => {
    expect(gatewayFailedIds(screens)).toEqual(["b", "d"])
  })
})
