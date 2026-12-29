import fs from "node:fs"
import path from "node:path"

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

const root = vi.hoisted(() => `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/tendril-runtime-${process.pid}`)
vi.mock("../../export", async (orig) => ({ ...(await orig<typeof import("../../export")>()), DEVICE_ROOT: root }))

import { readyRuntime, RUNTIME_DIR, RUNTIME_PLATFORMS, runtimeVersion } from "../build"

let builds = 0

function build(content: string, version = runtimeVersion()) {
  for (const platform of RUNTIME_PLATFORMS) {
    const dir = path.join(RUNTIME_DIR, "out", version, platform)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "entry.js"), `${platform} ${content}`)
    fs.writeFileSync(path.join(dir, "metadata.json"), JSON.stringify({ fileMetadata: { [platform]: { bundle: "entry.js" } } }))
  }
  const current = path.join(RUNTIME_DIR, "current.json")
  fs.writeFileSync(current, JSON.stringify({ version }))
  // Two builds are never finished in the same instant, but two test writes can be.
  fs.utimesSync(current, ++builds, builds)
}

describe("readyRuntime", () => {
  beforeEach(() => fs.rmSync(root, { recursive: true, force: true }))
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

  it("names a build by what it holds, so a phone never runs an old bundle with a newer build's files", () => {
    build("fonts 1")
    const first = readyRuntime()?.version
    expect(first).toMatch(/^[a-f0-9]{16}$/)
    build("fonts 2")
    expect(readyRuntime()?.version).not.toBe(first)
    build("fonts 1")
    expect(readyRuntime()?.version).toBe(first)
  })

  it("is null with no build, or one made for another version", () => {
    expect(readyRuntime()).toBeNull()
    build("fonts 1", "0000000000000000")
    expect(readyRuntime()).toBeNull()
  })
})
