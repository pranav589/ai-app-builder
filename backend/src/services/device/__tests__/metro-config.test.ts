import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { metroConfigForDevice } from "@app/shared/app-project/scaffold"

type Resolve = (context: { resolveRequest: Resolve; originModulePath: string }, name: string, platform: string) => unknown

const tmp: string[] = []
afterEach(() => tmp.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

/** Runs the generated config in `dir` with Expo's own config stubbed, and returns its resolver. */
function resolverOf(dir: string, projectId: string): Resolve {
  const base = { cacheStores: [], transformer: {}, resolver: {} }
  const requireStub = (name: string) => (name === "expo/metro-config" ? { getDefaultConfig: () => base } : require(name))
  const module = { exports: {} as { resolver: { resolveRequest: Resolve } } }
  new Function("require", "module", "__dirname", "process", metroConfigForDevice(projectId))(requireStub, module, dir, process)
  return module.exports.resolver.resolveRequest
}

describe("metroConfigForDevice package resolver", () => {
  const upstream = { resolveRequest: () => "upstream", originModulePath: "/app/index.js" }

  it("serves a pre-bundled added package from the project's _packages folder, and leaves everything else to Metro", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "metro-"))
    tmp.push(dir)
    fs.mkdirSync(path.join(dir, "_packages", "date-fns"), { recursive: true })
    fs.writeFileSync(path.join(dir, "_packages", "date-fns", "format.js"), "")
    const resolve = resolverOf(dir, "p1")
    expect(resolve(upstream as never, "date-fns/format", "android")).toEqual({ type: "sourceFile", filePath: path.join(dir, "_packages", "date-fns", "format.js") })
    expect(resolve(upstream as never, "react-native", "android")).toBe("upstream")
    expect(resolve(upstream as never, "./local", "android")).toBe("upstream")
  })

  it("lets the guarded loader reach the real package of the same name, not itself, while other files in _packages still get the loader", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "metro-"))
    tmp.push(dir)
    fs.mkdirSync(path.join(dir, "_packages"), { recursive: true })
    fs.writeFileSync(path.join(dir, "_packages", "react-native-svg.js"), "")
    const resolve = resolverOf(dir, "p1")
    const fromLoader = { ...upstream, originModulePath: path.join(dir, "_packages", "react-native-svg.js") }
    expect(resolve(fromLoader as never, "react-native-svg", "android")).toBe("upstream")
    expect(resolve(upstream as never, "react-native-svg", "android")).toEqual({ type: "sourceFile", filePath: path.join(dir, "_packages", "react-native-svg.js") })
    // Metro can report the same file with another drive-letter case; treating that as a different file made the loader require itself.
    const recased = { ...upstream, originModulePath: path.join(dir, "_packages", "react-native-svg.js").replace(/^[a-z]:/i, (d) => d.toUpperCase() === d ? d.toLowerCase() : d.toUpperCase()) }
    expect(resolve(recased as never, "react-native-svg", "android")).toBe("upstream")
    // A bundled package that needs react-native-svg gets the guarded loader too.
    const fromBundle = { ...upstream, originModulePath: path.join(dir, "_packages", "react-native-qrcode-svg.js") }
    expect(resolve(fromBundle as never, "react-native-svg", "android")).toEqual({ type: "sourceFile", filePath: path.join(dir, "_packages", "react-native-svg.js") })
  })

  it("is the same code for every project apart from the project id", () => {
    const strip = (id: string) => metroConfigForDevice(id).replace(JSON.stringify(id), "ID")
    expect(strip("proj-a")).toBe(strip("proj-b"))
  })
})
