import { describe, expect, it } from "vitest"
import { aligned, around } from "../align"

const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height })
const boxes = [box(100, 50, 40, 20), box(0, 0, 60, 30), box(70, 200, 10, 10)]

describe("aligned", () => {
  it("lines up edges and middles with the box around them all", () => {
    expect(around(boxes)).toEqual(box(0, 0, 140, 210))
    expect(aligned(boxes, "left").map((b) => b.left)).toEqual([0, 0, 0])
    expect(aligned(boxes, "right").map((b) => b.right)).toEqual([140, 140, 140])
    expect(aligned(boxes, "center").map((b) => (b.left + b.right) / 2)).toEqual([70, 70, 70])
    expect(aligned(boxes, "top").map((b) => b.top)).toEqual([0, 0, 0])
    expect(aligned(boxes, "bottom").map((b) => b.bottom)).toEqual([210, 210, 210])
    expect(aligned(boxes, "middle").map((b) => (b.top + b.bottom) / 2)).toEqual([105, 105, 105])
  })

  it("lines one up inside what it's in, keeping its size", () => {
    expect(aligned([box(5, 5, 20, 10)], "right", box(0, 0, 100, 100))).toEqual([box(80, 5, 20, 10)])
  })

  it("puts the same space between them whatever order they were picked in, without moving the outer two", () => {
    const x = aligned(boxes, "spread-x")
    expect(x.map((b) => b.left)).toEqual([100, 0, 75])
    expect(x.map((b) => b.top)).toEqual([50, 0, 200])
    const y = aligned(boxes, "spread-y")
    expect(y.map((b) => b.top)).toEqual([105, 0, 200])
  })
})
