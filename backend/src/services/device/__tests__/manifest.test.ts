import { describe, expect, it } from "vitest"

import { encodeManifest } from "../manifest"

const manifest = { id: "m1" }

describe("encodeManifest", () => {
  it.each([undefined, "multipart/mixed,application/expo+json,application/json"])("answers Expo Go (accept: %s) with multipart", (accept) => {
    const { contentType, body } = encodeManifest(manifest, accept)
    expect(contentType).toMatch(/^multipart\/mixed; boundary=/)
    expect(body.toString()).toContain(JSON.stringify(manifest))
  })

  it("answers a development build, which can't read multipart, with plain JSON", () => {
    const { contentType, body } = encodeManifest(manifest, "application/expo+json,application/json")
    expect(contentType).toBe("application/expo+json")
    expect(JSON.parse(body.toString())).toEqual(manifest)
  })
})
