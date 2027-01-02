import { describe, expect, it } from "vitest"
import { mergeSteps } from "../use-canvas-edits"

const STACK = "app/home.tsx:4:Stack"
const order = (...indexes: number[]) => indexes.map((index) => ({ eid: STACK, index }))

describe("mergeSteps", () => {
  it("makes one edit per element, keeping the text the source has", () => {
    const merged = mergeSteps([
      { id: "1", edits: [{ eid: "a", text: "Hell", from: "Hi" }] },
      { id: "2", edits: [{ eid: "a", text: "Hello", from: "Hell" }, { eid: "a", style: { left: "4px" } }] },
      { id: "3", edits: [{ eid: "a", style: { left: "8px", top: "2px" } }, { eid: "b", props: { variant: "title" } }] },
    ])
    expect(merged).toEqual([
      { eid: "a", text: "Hello", from: "Hi", style: { left: "8px", top: "2px" } },
      { eid: "b", props: { variant: "title" } },
    ])
  })

  it("keeps the last order of a container, and none at all when it ends where it started", () => {
    const moved = { id: "1", edits: [{ eid: STACK, children: { count: 2, order: order(1, 0) } }] }
    const back = { id: "2", edits: [{ eid: STACK, children: { count: 2, order: order(0, 1) } }] }
    expect(mergeSteps([moved])).toEqual(moved.edits)
    expect(mergeSteps([moved, back])).toEqual([])
  })

  it("gives a duplicate the changes its original had by then, and no later ones", () => {
    const merged = mergeSteps([
      { id: "1", edits: [{ eid: "a", text: "Yo", from: "Hi" }] },
      { id: "2", edits: [{ eid: "a~k", copyOf: "a" }, { eid: "b~k", copyOf: "b" }] },
      { id: "3", edits: [{ eid: "a", style: { left: "4px" } }, { eid: "a~k", text: "Hey", from: "Yo" }] },
    ])
    expect(merged).toEqual([
      { eid: "a", text: "Yo", from: "Hi", style: { left: "4px" } },
      { eid: "a~k", text: "Hey", from: "Hi" },
    ])
  })

  it("drops a text typed back to what it was", () => {
    expect(mergeSteps([{ id: "1", edits: [{ eid: "a", text: "Yo", from: "Hi" }, { eid: "a", text: "Hi", from: "Yo" }] }])).toEqual([])
  })
})
