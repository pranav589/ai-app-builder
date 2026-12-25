import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { DeviceDepsMissingError, exportExpoProject, sharedDepsPackageJson, syncExpoProject } from "@/lib/device/export"

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "device-export-test-"))
})

afterEach(() => {
  fs.rmSync(tmp, { force: true, recursive: true })
})

/** A fake shared install, as device:deps leaves it: node_modules plus the package.json it installed from. */
function installSharedDeps(packageJson = sharedDepsPackageJson()) {
  const dir = path.join(tmp, "_deps", "sdk-58")
  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true })
  fs.writeFileSync(path.join(dir, "package.json"), packageJson)
  return path.join(dir, "node_modules")
}

describe("exportExpoProject", () => {
  it("refuses to export before the shared deps are installed", () => {
    expect(() => exportExpoProject("proj1", { "app/home.tsx": "export default function Home() {}\n" }, tmp)).toThrow(DeviceDepsMissingError)
  })

  it("refuses to export against a shared install made from an older package list", () => {
    installSharedDeps(`{ "dependencies": { "expo": "~58.0.25" } }`)
    expect(() => exportExpoProject("proj1", { "app/home.tsx": "export default function Home() {}\n" }, tmp)).toThrow(/out of date/)
  })

  it("writes every file plus babel/metro/.gitignore, and links node_modules to the shared install", () => {
    const sdkNodeModules = installSharedDeps()
    fs.writeFileSync(path.join(sdkNodeModules, "marker.txt"), "shared\n")

    const outDir = exportExpoProject(
      "proj1",
      { "app/home.tsx": "export default function Home() {}\n", "package.json": "{}\n", "theme/index.tsx": "// theme\n" },
      tmp
    )

    expect(fs.readFileSync(path.join(outDir, "app/home.tsx"), "utf8")).toContain("export default function Home")
    expect(fs.existsSync(path.join(outDir, "babel.config.js"))).toBe(true)
    expect(fs.existsSync(path.join(outDir, "metro.config.js"))).toBe(true)
    expect(fs.existsSync(path.join(outDir, ".gitignore"))).toBe(true)
    // node_modules is linked to the shared install, not copied: the marker file is reachable through it.
    expect(fs.readFileSync(path.join(outDir, "node_modules", "marker.txt"), "utf8")).toBe("shared\n")
  })

  describe("the Metro cache", () => {
    type Store = { get: (key: Buffer) => Promise<unknown>; set: (key: Buffer, result: unknown) => void }
    const key = Buffer.from("same-file")
    const result = (code: string) => ({ dependencies: [], output: [{ type: "js/module", data: { code, map: [] } }] })

    /** Each project's generated metro.config.js, run on top of one shared store, as the real ones are. */
    function storesOf(...ids: string[]) {
      installSharedDeps()
      const disk = new Map<string, unknown>()
      const shared = { get: async (k: Buffer) => disk.get(k.toString("hex")) ?? null, set: (k: Buffer, v: unknown) => void disk.set(k.toString("hex"), v), clear: () => disk.clear() }
      const load = createRequire(import.meta.url)
      return ids.map((id) => {
        const source = fs.readFileSync(path.join(exportExpoProject(id, { "app/home.tsx": "" }, tmp), "metro.config.js"), "utf8")
        const mod = { exports: {} as { cacheVersion: string; cacheStores: Store[] } }
        const req = (name: string) => (name === "expo/metro-config" ? { getDefaultConfig: () => ({ cacheStores: [shared], transformer: {}, resolver: {} }) } : load(name))
        new Function("require", "module", "__dirname", source)(req, mod, tmp)
        return { version: mod.exports.cacheVersion, store: mod.exports.cacheStores[0] }
      })
    }

    it("shares a compiled library file between projects, so a new project doesn't compile React Native again", async () => {
      const [a, b] = storesOf("proj-a", "proj-b")
      expect(a.version).toBe(b.version)
      a.store.set(key, result("module.exports = 1"))
      expect(await b.store.get(key)).toEqual(result("module.exports = 1"))
    })

    it("keeps a result that names its project to itself, so a shared node_modules can't serve another project's routes", async () => {
      const [a, b] = storesOf("proj-a", "proj-b")
      a.store.set(key, result('require.context("../../../../proj-a/app")'))
      expect(await b.store.get(key)).toBeNull()
      b.store.set(key, result('require.context("../../../../proj-b/app")'))
      expect(await a.store.get(key)).toEqual(result('require.context("../../../../proj-a/app")'))
      expect(await b.store.get(key)).toEqual(result('require.context("../../../../proj-b/app")'))
    })
  })

  it("drops a file from a previous export that the current workspace no longer has", () => {
    installSharedDeps()
    const first = exportExpoProject("proj1", { "app/old-screen.tsx": "export default function Old() {}\n" }, tmp)
    expect(fs.existsSync(path.join(first, "app/old-screen.tsx"))).toBe(true)

    const second = exportExpoProject("proj1", { "app/home.tsx": "export default function Home() {}\n" }, tmp)
    expect(fs.existsSync(path.join(second, "app/old-screen.tsx"))).toBe(false)
    expect(fs.existsSync(path.join(second, "app/home.tsx"))).toBe(true)
  })

  it("installs the packages a connected app imports, so Metro never resolves them from the repo root (a second React: white screen)", () => {
    const deps = JSON.parse(sharedDepsPackageJson()).dependencies
    expect(deps).toHaveProperty("axios")
    expect(deps).toHaveProperty("@tanstack/react-query")
  })
})

describe("syncExpoProject", () => {
  const home = "export default function Home() {}\n"

  it("reports only the files that changed, so a running Metro sees only the edit", () => {
    installSharedDeps()
    const files = { "app/home.tsx": home, "app/other.tsx": "// other\n", "package.json": "{}\n" }
    expect(syncExpoProject("proj1", files, tmp).changed).toContain("app/home.tsx")

    expect(syncExpoProject("proj1", files, tmp).changed).toEqual([])
    expect(syncExpoProject("proj1", { ...files, "app/home.tsx": home + "// edited\n" }, tmp).changed).toEqual(["app/home.tsx"])
  })

  it("reports a removed file as changed and deletes it", () => {
    installSharedDeps()
    const { dir } = syncExpoProject("proj1", { "app/a.tsx": "", "app/b.tsx": "" }, tmp)
    expect(syncExpoProject("proj1", { "app/a.tsx": "" }, tmp).changed).toEqual(["app/b.tsx"])
    expect(fs.existsSync(path.join(dir, "app/b.tsx"))).toBe(false)
  })

  it("leaves files Expo's CLI rewrites alone, so they never count as an edit", () => {
    installSharedDeps()
    const { dir } = syncExpoProject("proj1", { "app/home.tsx": home }, tmp)
    fs.appendFileSync(path.join(dir, ".gitignore"), ".expo/\n")
    expect(syncExpoProject("proj1", { "app/home.tsx": home }, tmp).changed).toEqual([])
  })

  it("points the device build's entry at the live-reload client, which loads the app's own entry", () => {
    installSharedDeps()
    const { dir } = syncExpoProject("proj1", { "package.json": JSON.stringify({ main: "expo-router/entry" }) }, tmp)
    expect(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).main).toBe("device-entry.js")
    expect(fs.readFileSync(path.join(dir, "device-entry.js"), "utf8")).toContain(`require("expo-router/entry")`)
  })

  it("adds the error reporter to the phone preview's export", () => {
    installSharedDeps()
    const { dir } = syncExpoProject("proj1", { "package.json": JSON.stringify({ main: "expo-router/entry" }) }, tmp)
    expect(fs.readFileSync(path.join(dir, "device-errors.js"), "utf8")).toContain("setGlobalHandler")
  })
})
