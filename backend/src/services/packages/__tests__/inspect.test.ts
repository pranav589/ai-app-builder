import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { nativePackages, shipsTypes, stubDeclaration, typesPackageName } from "../inspect"

const tmp: string[] = []
function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-inspect-"))
  tmp.push(root)
  for (const [p, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true })
    fs.writeFileSync(path.join(root, p), content)
  }
  return root
}
afterEach(() => tmp.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

describe("nativePackages", () => {
  it("is empty for plain JavaScript", () => {
    expect(nativePackages(project({ "node_modules/date-fns/package.json": "{}", "node_modules/date-fns/index.js": "" }))).toEqual([])
  })

  it.each([["android/build.gradle"], ["ios/Mod.m"], ["expo-module.config.json"], ["Mod.podspec"], ["binding.gyp"]])("names a package that has %s", (marker) => {
    expect(nativePackages(project({ "node_modules/x/package.json": "{}", [`node_modules/x/${marker}`]: "" }))).toEqual(["x"])
  })

  it("names scoped packages, and every package that has native code", () => {
    const root = project({ "node_modules/@s/p/package.json": "{}", "node_modules/@s/p/android/a": "", "node_modules/y/package.json": "{}", "node_modules/y/ios/a": "", "node_modules/z/package.json": "{}" })
    expect(nativePackages(root).sort()).toEqual(["@s/p", "y"])
  })
})

describe("shipsTypes", () => {
  it("finds a types field, an exports types condition or an index.d.ts", () => {
    expect(shipsTypes(project({ "package.json": '{"types":"x.d.ts"}' }))).toBe(true)
    expect(shipsTypes(project({ "package.json": '{"exports":{".":{"types":"./a.d.ts","default":"./a.js"}}}' }))).toBe(true)
    expect(shipsTypes(project({ "package.json": "{}", "index.d.ts": "" }))).toBe(true)
    expect(shipsTypes(project({ "package.json": '{"main":"a.js"}' }))).toBe(false)
  })
})

describe("types helpers", () => {
  it("maps a name to its DefinitelyTyped package", () => {
    expect(typesPackageName("lodash")).toBe("@types/lodash")
    expect(typesPackageName("@scope/pkg")).toBe("@types/scope__pkg")
  })

  it("declares the package and its subpaths", () => {
    expect(stubDeclaration("x")).toBe('declare module "x"\ndeclare module "x/*"\n')
  })
})
