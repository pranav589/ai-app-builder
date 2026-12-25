import { describe, expect, it } from "vitest"

import { packageKey, parsePackageRequest } from "../spec"

describe("parsePackageRequest", () => {
  it("reads a name with and without a version", () => {
    expect(parsePackageRequest("date-fns")).toEqual({ name: "date-fns", range: "latest" })
    expect(parsePackageRequest("date-fns@4")).toEqual({ name: "date-fns", range: "4" })
    expect(parsePackageRequest("@scope/pkg@^1.2.0")).toEqual({ name: "@scope/pkg", range: "^1.2.0" })
    expect(parsePackageRequest("@scope/pkg")).toEqual({ name: "@scope/pkg", range: "latest" })
  })

  it.each(["https://evil.test/x.tgz", "git+https://github.com/a/b", "file:../x", "npm:other@1", "../x", "a b", "UPPER", "", "x; rm -rf /", "pkg@>=1 || 2"])("rejects %j", (input) => {
    expect(parsePackageRequest(input)).toHaveProperty("error")
  })
})

describe("packageKey", () => {
  it("makes a folder-safe name", () => {
    expect(packageKey("@scope/pkg", "1.0.0")).toBe("@scope+pkg@1.0.0")
  })
})
