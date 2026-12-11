import { describe, expect, it } from "vitest"
import { lottieProblems } from "../upload-animations"

const lottie = (extra: Record<string, unknown> = {}) => JSON.stringify({ v: "5.9.0", fr: 60, ip: 0, op: 60, w: 128, h: 128, layers: [], assets: [], ...extra })

describe("lottieProblems", () => {
  it("accepts a plain Lottie document", () => expect(lottieProblems(lottie())).toEqual([]))
  it("rejects invalid JSON and non-Lottie JSON", () => {
    expect(lottieProblems("{")).toEqual(["not valid JSON"])
    expect(lottieProblems("{}")[0]).toContain("not a Lottie document")
  })
  it("rejects expressions", () => expect(lottieProblems(lottie({ layers: [{ ks: { o: { x: "var $bm_rt = 1;" } } }] }))).toEqual(["contains expressions"]))
  it("rejects image assets", () => expect(lottieProblems(lottie({ assets: [{ id: "image_0", p: "data:image/png;base64,AAAA" }] }))).toEqual(["contains image assets"]))
  it("allows precompositions, which have no image path", () => expect(lottieProblems(lottie({ assets: [{ id: "comp_0", layers: [] }] }))).toEqual([]))
  it("rejects a file over the size limit", () => expect(lottieProblems(lottie({ pad: "x".repeat(150_001) }))[0]).toContain("over the"))
})
