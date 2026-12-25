import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const runNpm = vi.fn()
vi.mock("@/lib/packages/npm", () => ({ runNpm: (...a: unknown[]) => runNpm(...a) }))

const { installReleased, recordInstalled } = await import("../shared-deps")
const { setReleasedPackages } = await import("../catalog")

let dir: string
beforeEach(() => {
  runNpm.mockReset().mockResolvedValue("")
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "shared-deps-"))
})
afterEach(() => {
  setReleasedPackages({})
  fs.rmSync(dir, { recursive: true, force: true })
})

describe("the shared install phone previews resolve packages in", () => {
  it("gets a released package without package.json naming it yet", async () => {
    fs.writeFileSync(path.join(dir, "package.json"), "{}")
    await installReleased({ "toastify-react-native": { version: "7.2.3", since: 6 } }, dir)
    expect(runNpm).toHaveBeenCalledWith(expect.arrayContaining(["install", "--no-save", "--ignore-scripts", "toastify-react-native@7.2.3"]), expect.objectContaining({ cwd: dir }))
    expect(fs.readFileSync(path.join(dir, "package.json"), "utf8")).toBe("{}")
  })

  it("is left alone on a server that has no shared install", async () => {
    await installReleased({ x: { version: "1.0.0", since: 6 } }, dir)
    expect(runNpm).not.toHaveBeenCalled()
  })

  it("names the package once the catalog does", () => {
    fs.writeFileSync(path.join(dir, "package.json"), "{}")
    setReleasedPackages({ "toastify-react-native": { version: "7.2.3", since: 6 } })
    recordInstalled(dir)
    expect(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).dependencies["toastify-react-native"]).toBe("7.2.3")
  })
})
