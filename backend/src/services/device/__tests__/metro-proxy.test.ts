import { describe, expect, it } from "vitest"

import { projectOfHmrMessage, rewriteHmrMessage } from "../hmr-proxy"
import { isPhoneMetroPath } from "../metro-proxy"

describe("isPhoneMetroPath", () => {
  it("allows the entry bundle, its source map and assets", () => {
    expect(isPhoneMetroPath("device-entry.bundle?platform=ios&dev=true")).toBe(true)
    expect(isPhoneMetroPath("device-entry.map?platform=ios")).toBe(true)
    expect(isPhoneMetroPath("assets/?unstable_path=.%2Fassets/icon.png?platform=ios&hash=abc")).toBe(true)
  })

  it("refuses the rest of what Metro serves", () => {
    for (const target of ["open-stack-frame", "symbolicate", "status", "json/list", "node_modules/x/index.bundle", "index.bundle", "message"]) {
      expect(isPhoneMetroPath(target)).toBe(false)
    }
  })
})

describe("HMR message routing", () => {
  const register = (...entryPoints: string[]) => JSON.stringify({ type: "register-entrypoints", entryPoints })

  it("finds the project from a registered bundle URL", () => {
    expect(projectOfHmrMessage(register("https://app.example.com/api/device/proj-1/metro/device-entry.bundle?platform=ios"))).toBe("proj-1")
    expect(projectOfHmrMessage(register("http://localhost:8081/index.bundle"))).toBeNull()
    expect(projectOfHmrMessage(JSON.stringify({ type: "log" }))).toBeNull()
    expect(projectOfHmrMessage("not json")).toBeNull()
  })

  it("points the project's entry points at its Metro and drops another project's", () => {
    const rewritten = JSON.parse(
      rewriteHmrMessage(register("https://h/api/device/p1/metro/device-entry.bundle?platform=ios&dev=true", "https://h/api/device/p2/metro/device-entry.bundle"), "p1", 9000)
    )
    expect(rewritten.entryPoints).toEqual(["http://127.0.0.1:9000/device-entry.bundle?platform=ios&dev=true"])
  })

  it("leaves other messages alone", () => {
    const log = JSON.stringify({ type: "log", data: ["x"] })
    expect(rewriteHmrMessage(log, "p1", 9000)).toBe(log)
  })
})
