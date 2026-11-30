import { describe, expect, it } from "vitest"
import { AppBackendError } from "../contract"
import { parseUpload, typeOfKey } from "../uploads"

const png = `data:image/png;base64,${Buffer.from("x").toString("base64")}`

describe("parseUpload", () => {
  it("accepts a supported type and names a dated key", () => {
    const u = parseUpload(png)
    expect(u.type).toBe("image/png")
    expect(u.key).toMatch(/^uploads\/\d{4}-\d{2}\/[0-9a-f-]{36}\.png$/)
  })

  it("refuses unsupported types, non data URLs and oversized files", () => {
    expect(() => parseUpload("data:text/html;base64,AAAA")).toThrow(AppBackendError)
    expect(() => parseUpload("nope")).toThrow(AppBackendError)
    expect(() => parseUpload(`data:image/png;base64,${Buffer.alloc(9 * 1024 * 1024).toString("base64")}`)).toThrow(/too large/)
  })
})

describe("typeOfKey", () => {
  it("round-trips a key we issued and 404s anything else", () => {
    expect(typeOfKey(parseUpload(png).key)).toBe("image/png")
    expect(() => typeOfKey("../etc/passwd")).toThrow(expect.objectContaining({ status: 404 }))
  })
})
