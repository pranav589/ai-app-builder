import { describe, expect, it, vi } from "vitest"

import { DEVICE_ERRORS, deviceEntrySource, errorReporterSource } from "../live-entry"

/** Runs the phone's reporter file the way the phone would, against fakes for the three things it touches. */
function load(extra: unknown = { deviceErrors: { url: "https://api.test/api/device/p1/errors" } }) {
  const fetchMock = vi.fn(async (_url: string, _init: { body: string }) => ({}))
  let installed: ((e: unknown, fatal?: boolean) => void) | undefined
  const previous = vi.fn()
  const logError = vi.fn()
  const logWarn = vi.fn()
  const fakeConsole = { error: logError, warn: logWarn }
  const ErrorUtils = { getGlobalHandler: () => previous, setGlobalHandler: (h: typeof installed) => void (installed = h) }
  // The imports become parameters; everything else is the file as shipped.
  const body = errorReporterSource.replace(/^import .*$/gm, "")
  const Dimensions = { get: () => ({ width: 359.6, height: 800 }) }
  const PixelRatio = { getFontScale: () => 1.3 }
  new Function("Constants", "Dimensions", "PixelRatio", "Platform", "fetch", "console", "globalThis", body)({ expoConfig: { extra }, deviceName: "Pixel 7" }, Dimensions, PixelRatio, { OS: "android", Version: 34 }, fetchMock, fakeConsole, { ErrorUtils })
  const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
  return { fetchMock, installed: () => installed!, previous, fakeConsole, logError, logWarn, sent }
}

describe("the device entry", () => {
  function loadEntry({ tendrilApp, expoGo = true, version = "1", project }: { tendrilApp?: number; expoGo?: boolean; version?: string; project?: string } = {}) {
    const goHome = vi.fn()
    const backListeners: (() => boolean)[] = []
    const require = vi.fn()
    let screen: (() => unknown) | undefined
    const createElement = (type: unknown, _props: unknown, ...children: unknown[]) => ({ type, children })
    const body = deviceEntrySource.replace(/^import .*$/gm, "")
    new Function("Constants", "BackHandler", "require", "isRunningInExpoGo", "requireOptionalNativeModule", "registerRootComponent", "createElement", "View", "Text", body)(
      { expoConfig: { extra: { tendrilApp, deviceProject: project } } },
      { addEventListener: (_: string, listener: () => boolean) => void backListeners.push(listener) },
      require,
      () => expoGo,
      (name: string) => (name === "TendrilHost" ? (expoGo ? null : { goHome }) : { nativeBuildVersion: version }),
      (component: () => unknown) => void (screen = component),
      createElement,
      "View",
      "Text"
    )
    return { goHome, backListeners, require, message: () => screen && JSON.stringify(screen()) }
  }

  it("loads the app where it can run, and says which app to get where it would crash", () => {
    for (const opts of [{}, { expoGo: false }, { tendrilApp: 2, expoGo: false, version: "2" }]) {
      const { require, message } = loadEntry(opts)
      expect(require).toHaveBeenCalledWith("expo-router/entry")
      expect(message()).toBeUndefined()
    }
    const inExpoGo = loadEntry({ tendrilApp: 1 })
    expect(inExpoGo.require).not.toHaveBeenCalled()
    expect(inExpoGo.message()).toContain("This app needs the Tendril app")
    const old = loadEntry({ tendrilApp: 2, expoGo: false })
    expect(old.require).not.toHaveBeenCalled()
    expect(old.message()).toContain("Update the Tendril app")
  })

  it("takes the back button to the home screen in the Tendril app, except from the home screen itself", () => {
    const project = loadEntry({ expoGo: false })
    expect(project.backListeners).toHaveLength(1)
    expect(project.backListeners[0]()).toBe(true)
    expect(project.goHome).toHaveBeenCalled()
    expect(loadEntry({ expoGo: false, project: "tendril-shell" }).backListeners).toHaveLength(0)
    expect(loadEntry().backListeners).toHaveLength(0)
  })

  it("loads the error reporter before the app's own entry", () => {
    const reporter = deviceEntrySource.indexOf(`import "./${DEVICE_ERRORS}"`)
    expect(reporter).toBeGreaterThan(-1)
    expect(reporter).toBeLessThan(deviceEntrySource.indexOf('require("expo-router/entry")'))
  })
})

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

  it("says which phone the error came from: window, text size, system version and model", () => {
    const { installed, sent } = load()
    installed()(new Error("boom"), false)
    expect(sent()[0].device).toEqual({ width: 360, height: 800, fontScale: 1.3, osVersion: "34", model: "Pixel 7" })
  })

  it("keeps the maps library's harmless message off the screen, and nothing else", () => {
    const { fakeConsole, logError } = load()
    fakeConsole.error("AnimatedRegion could not obtain AnimatedWithChildren base class")
    expect(logError).not.toHaveBeenCalled()
    fakeConsole.error("something else")
    expect(logError).toHaveBeenCalledWith("something else")
  })

  it("reports a promise rejection nobody handled, through React Native's own warning, which still prints", () => {
    const { fakeConsole, logWarn, sent } = load()
    const warning = "Possible Unhandled Promise Rejection (id: 3):\nTypeError: undefined is not an object\n    at load (app.js:1:1)"
    fakeConsole.warn(warning)
    expect(sent()[0]).toMatchObject({ message: "TypeError: undefined is not an object", source: "promise" })
    expect(logWarn).toHaveBeenCalledWith(warning)
    fakeConsole.warn("Some other warning")
    expect(sent()).toHaveLength(1)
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
