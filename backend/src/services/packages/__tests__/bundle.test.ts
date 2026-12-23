import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { bundleSpecifier } from "../bundle"

const tmp: string[] = []
function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-bundle-"))
  tmp.push(root)
  for (const [p, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true })
    fs.writeFileSync(path.join(root, p), content)
  }
  return root
}
afterEach(() => tmp.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

describe("bundleSpecifier", () => {
  it("bundles a package's own code and its dependencies", async () => {
    const root = project({
      "node_modules/lib/package.json": '{"name":"lib","main":"index.js"}',
      "node_modules/lib/index.js": 'module.exports = require("helper") + 1',
      "node_modules/helper/package.json": '{"name":"helper","main":"index.js"}',
      "node_modules/helper/index.js": "module.exports = 41",
    })
    const { code, requires } = await bundleSpecifier("lib", root)
    expect(code).not.toContain('require("helper")')
    expect(requires).toEqual([])
  })

  it("leaves a catalog package to the app and reports it, even when it isn't installed (a peer dependency)", async () => {
    const root = project({
      "node_modules/qr/package.json": '{"name":"qr","main":"index.js"}',
      "node_modules/qr/index.js": 'var Svg = require("react-native-svg"); module.exports = { Svg: Svg, Circle: require("react-native-svg/lib/x") }',
    })
    const { code, requires } = await bundleSpecifier("qr", root)
    expect(code).toContain('require("react-native-svg")')
    expect(requires).toEqual(["react-native-svg"])
  })

  it("rejects code that needs Node", async () => {
    const root = project({ "node_modules/n/package.json": '{"name":"n","main":"i.js"}', "node_modules/n/i.js": 'module.exports = require("fs")' })
    await expect(bundleSpecifier("n", root)).rejects.toThrow()
  })
})
