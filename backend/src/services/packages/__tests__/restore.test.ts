import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { cacheDirOf, metaFile, readMeta } from "../location"
import { restorePackage } from "../packages.service"

const tmp: string[] = []
const root = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-restore-"))
  tmp.push(dir)
  return dir
}
afterEach(() => tmp.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

function cache(dir: string, meta: object) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(metaFile(dir), JSON.stringify(meta))
}

describe("a package the app lists but the cache may lack", () => {
  it("is used as it is when the cache has it", async () => {
    const r = root()
    cache(cacheDirOf("date-fns", "4.4.0", r), { name: "date-fns", version: "4.4.0", runtime: "js" })
    expect(await restorePackage("date-fns", "4.4.0", r)).toEqual({ name: "date-fns", version: "4.4.0", runtime: "js" })
  })

  it("isn't read from an entry written before packages had a runtime, so it is installed again", () => {
    const r = root()
    cache(cacheDirOf("date-fns", "4.4.0", r), { name: "date-fns", version: "4.4.0", native: false })
    expect(readMeta(cacheDirOf("date-fns", "4.4.0", r))).toBeNull()
  })
})
