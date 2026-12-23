import { describe, expect, it, vi } from "vitest"

import { DEVICE_ERRORS, errorReporterSource, liveEntrySource } from "../live-entry"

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

describe("the phone's entry, when a new build lands", () => {
  type FakeSocket = { url: string; onopen: () => void; onclose: () => void; onmessage: (e: { data: string }) => void; close: () => void; send: (data: string) => void }
  function loadEntry(dev: boolean, deviceLive: object = { url: "ws://x/live", build: "b1" }, { tendrilApp, expoGo = true, version = "1", project }: { tendrilApp?: number; expoGo?: boolean; version?: string; project?: string } = {}) {
    const goHome = vi.fn()
    const backListeners: (() => boolean)[] = []
    const sockets: FakeSocket[] = []
    const alert = vi.fn()
    const require = vi.fn()
    let screen: (() => unknown) | undefined
    const createElement = (type: unknown, _props: unknown, ...children: unknown[]) => ({ type, children })
    let appState = (_: string) => {}
    const body = liveEntrySource.replace(/^import .*$/gm, "")
    const Socket = function (this: FakeSocket, url: string) {
      this.url = url
      this.close = vi.fn()
      this.send = vi.fn()
      sockets.push(this)
    }
    const AppState = { addEventListener: (_: string, listener: typeof appState) => void (appState = listener) }
    const Dimensions = { get: () => ({ width: 411.4, height: 914 }) }
    const initialWindowMetrics = { insets: { top: 35.6, bottom: 24 } }
    new Function("Constants", "Alert", "AppState", "BackHandler", "DevSettings", "Dimensions", "PixelRatio", "Platform", "initialWindowMetrics", "WebSocket", "__DEV__", "require", "isRunningInExpoGo", "requireOptionalNativeModule", "registerRootComponent", "createElement", "View", "Text", body)(
      { expoConfig: { extra: { deviceLive, tendrilApp, deviceProject: project } }, deviceName: "Pixel 8" },
      { alert },
      AppState,
      { addEventListener: (_: string, listener: () => boolean) => void backListeners.push(listener) },
      { reload: vi.fn() },
      Dimensions,
      { getFontScale: () => 1.15 },
      { OS: "android", Version: 34 },
      initialWindowMetrics,
      Socket,
      dev,
      require,
      () => expoGo,
      (name: string) => (name === "TendrilHost" ? (expoGo ? null : { goHome }) : { nativeBuildVersion: version }),
      (component: () => unknown) => void (screen = component),
      createElement,
      "View",
      "Text"
    )
    const build = (id: string, live = false) => sockets.at(-1)!.onmessage({ data: JSON.stringify({ type: "build", id, live }) })
    return { alert, goHome, backListeners, build, sockets, appState: (s: string) => appState(s), require, message: () => screen && JSON.stringify(screen()) }
  }

  it("loads the app where it can run, and says which app to get where it would crash", () => {
    for (const opts of [{}, { expoGo: false }, { tendrilApp: 2, expoGo: false, version: "2" }]) {
      const { require, message } = loadEntry(true, undefined, opts)
      expect(require).toHaveBeenCalledWith("expo-router/entry")
      expect(message()).toBeUndefined()
    }
    const inExpoGo = loadEntry(true, undefined, { tendrilApp: 1 })
    expect(inExpoGo.require).not.toHaveBeenCalled()
    expect(inExpoGo.message()).toContain("This app needs the Tendril app")
    const old = loadEntry(true, undefined, { tendrilApp: 2, expoGo: false })
    expect(old.require).not.toHaveBeenCalled()
    expect(old.message()).toContain("Update the Tendril app")
  })

  it("takes the back button to the home screen in the Tendril app, except from the home screen itself", () => {
    const project = loadEntry(true, undefined, { expoGo: false })
    expect(project.backListeners).toHaveLength(1)
    expect(project.backListeners[0]()).toBe(true)
    expect(project.goHome).toHaveBeenCalled()
    expect(loadEntry(true, undefined, { expoGo: false, project: "tendril-shell" }).backListeners).toHaveLength(0)
    expect(loadEntry(true).backListeners).toHaveLength(0)
  })

  it("a development app says so only once its project has no live preview to get edits from", () => {
    const { alert, build } = loadEntry(true)
    build("b2", true)
    build("b2", false) // it already got b2's edits by Fast Refresh
    expect(alert).not.toHaveBeenCalled()
    build("b3", false)
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it("a production app announces each one, one alert at a time, and again after the last was dismissed", () => {
    const { alert, build } = loadEntry(false)
    build("b1") // the one it is
    expect(alert).not.toHaveBeenCalled()
    build("b2")
    build("b3")
    expect(alert).toHaveBeenCalledTimes(1)
    alert.mock.calls[0][2][0].onPress()
    build("b3") // the open alert covered it
    expect(alert).toHaveBeenCalledTimes(1)
    build("b4")
    expect(alert).toHaveBeenCalledTimes(2)
  })

  it("tells the platform which phone it is as soon as the socket opens", () => {
    const { sockets } = loadEntry(true)
    sockets[0].onopen()
    expect(JSON.parse(vi.mocked(sockets[0].send).mock.calls[0][0])).toEqual({ type: "device", platform: "android", width: 411, height: 914, insets: { top: 36, bottom: 24 }, fontScale: 1.15, osVersion: "34", model: "Pixel 8" })
  })

  it("coming back from the background reconnects, saying which build it knows", () => {
    const { build, sockets, appState } = loadEntry(true, { url: "ws://x/live?dev=1" })
    expect(sockets[0].url).toBe("ws://x/live?dev=1&have=")
    sockets[0].onopen()
    build("b2", true)
    appState("inactive")
    appState("active")
    expect(sockets).toHaveLength(1)
    appState("background")
    appState("active")
    expect(sockets[1].url).toBe("ws://x/live?dev=1&have=b2&again=1")
    expect(sockets[0].close).toHaveBeenCalled()
    vi.useFakeTimers()
    sockets[0].onclose() // the replaced one must not open a third
    vi.runAllTimers()
    vi.useRealTimers()
    expect(sockets).toHaveLength(2)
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

describe("the device entry", () => {
  it("loads the error reporter before the app's own entry", () => {
    const reporter = liveEntrySource.indexOf(`import "./${DEVICE_ERRORS}"`)
    expect(reporter).toBeGreaterThan(-1)
    expect(reporter).toBeLessThan(liveEntrySource.indexOf('require("expo-router/entry")'))
  })
})
