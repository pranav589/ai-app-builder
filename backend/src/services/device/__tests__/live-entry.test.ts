import { describe, expect, it, vi } from "vitest"

import { DEVICE_ERRORS, errorReporterSource, liveEntrySource } from "../live-entry"

/** Runs the phone's reporter file the way the phone would, against fakes for the three things it touches. */
function load(extra: unknown = { deviceErrors: { url: "https://api.test/api/device/p1/errors" } }) {
  const fetchMock = vi.fn(async (_url: string, _init: { body: string }) => ({}))
  let installed: ((e: unknown, fatal?: boolean) => void) | undefined
  const previous = vi.fn()
  const logError = vi.fn()
  const fakeConsole = { error: logError }
  const ErrorUtils = { getGlobalHandler: () => previous, setGlobalHandler: (h: typeof installed) => void (installed = h) }
  // The two imports become parameters; everything else is the file as shipped.
  const body = errorReporterSource.replace(/^import .*$/gm, "")
  new Function("Constants", "Platform", "fetch", "console", "globalThis", body)({ expoConfig: { extra } }, { OS: "android" }, fetchMock, fakeConsole, { ErrorUtils })
  const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
  return { fetchMock, installed: () => installed!, previous, fakeConsole, logError, sent }
}

describe("the phone's error reporter", () => {
  it("is valid JavaScript with the stack split on a real newline escape", () => {
    expect(() => load()).not.toThrow()
    const { installed, sent } = load()
    installed()(Object.assign(new Error("boom"), { stack: "Error: boom\n    at Home (app.js:1:1)" }), true)
    expect(sent()[0]).toMatchObject({ message: "boom", fatal: true, source: "global", platform: "android" })
  })

  it("reports an uncaught error and still runs the handler it replaced", () => {
    const { installed, previous, sent } = load()
    const err = new Error("x is not a function")
    installed()(err, false)
    expect(previous).toHaveBeenCalledWith(err, false)
    expect(sent()).toHaveLength(1)
  })

  it("reports an error React caught, and still logs it", () => {
    const { fakeConsole, logError, sent } = load()
    const err = new Error("render failed")
    fakeConsole.error("The above error occurred", err)
    expect(sent()[0]).toMatchObject({ message: "render failed", source: "react" })
    expect(logError).toHaveBeenCalledWith("The above error occurred", err)
  })

  it("sends a repeated error once, and no more than 20 different ones", () => {
    const { installed, sent } = load()
    for (let i = 0; i < 5; i++) installed()(new Error("same"), false)
    expect(sent()).toHaveLength(1)
    for (let i = 0; i < 40; i++) installed()(new Error(`different ${i}`), false)
    expect(sent()).toHaveLength(20)
  })

  it("does nothing when the manifest names no endpoint (a store build never gets one), and ignores plain console.error", () => {
    const { installed, fakeConsole, fetchMock } = load({})
    installed()(new Error("boom"), false)
    fakeConsole.error("just a message")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("never throws into the app, even when sending fails", () => {
    const { installed, fetchMock } = load()
    fetchMock.mockImplementation(() => {
      throw new Error("offline")
    })
    expect(() => installed()(new Error("boom"), false)).not.toThrow()
  })
})

describe("the device entry", () => {
  it("loads the error reporter before the app's own entry", () => {
    const reporter = liveEntrySource.indexOf(`import "./${DEVICE_ERRORS}"`)
    expect(reporter).toBeGreaterThan(-1)
    expect(reporter).toBeLessThan(liveEntrySource.indexOf('import "expo-router/entry"'))
  })
})
