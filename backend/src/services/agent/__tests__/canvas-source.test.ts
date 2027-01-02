import { describe, expect, it } from "vitest"
import { placeEdits } from "../canvas-source"

const HOME = "app/home.tsx"
const STACK = `${HOME}:2:Stack`
const files = {
  [HOME]: `const a = (
  <Stack>
    <Text>One</Text>
    <Row><Text>Left</Text><Text>Right</Text></Row>
  </Stack>
)
`,
}
const copied = { eid: STACK, children: { count: 2, order: [{ eid: STACK, index: 0 }, { eid: `${STACK}~k1`, index: 0 }, { eid: STACK, index: 1 }] } }

describe("placeEdits", () => {
  it("changes a duplicate and its original each on their own, in whatever order the edits come", () => {
    const r = placeEdits(files, [
      { eid: `${HOME}:3:Text~k1`, text: "Two", from: "One" },
      { eid: `${HOME}:3:Text`, props: { variant: "title" } },
      { eid: `${HOME}:4:Row`, props: { gap: "lg" } },
      copied,
    ])
    expect(r.failed).toEqual([])
    expect(r.changed[HOME]).toContain(`    <Text variant="title">One</Text>
    <Text>Two</Text>
    <Row gap="lg"><Text>Left`)
    expect(r.moved).toMatchObject({ [`${HOME}:3:Text~k1`]: `${HOME}:4:Text`, [`${HOME}:4:Row`]: `${HOME}:5:Row` })
  })

  it("finds the right one of two that no longer share a line", () => {
    const row = `${HOME}:4:Row`
    const split = { eid: row, children: { count: 2, order: [{ eid: row, index: 0 }, { eid: row, index: 1 }, { eid: `${row}~k1`, index: 1 }] } }
    const r = placeEdits(files, [split, { eid: `${HOME}:4:Text`, text: "R", from: "Right" }])
    expect(r.failed).toEqual([])
    expect(r.changed[HOME]).toContain(`      <Text>R</Text>\n      <Text>Right</Text>`)
    // Nothing says which of them a size is for.
    expect(placeEdits(files, [split, { eid: `${HOME}:4:Text`, props: { variant: "title" } }]).failed).toHaveLength(1)
  })

  it("drops edits to what was then deleted, and says once when a duplicate can't be made", () => {
    const gone = placeEdits(files, [{ eid: `${HOME}:3:Text`, text: "x", from: "One" }, { eid: STACK, children: { count: 2, order: [{ eid: STACK, index: 1 }] } }])
    expect(gone.failed).toEqual([])
    expect(gone.changed[HOME]).not.toContain("One")
    const stale = placeEdits(files, [{ ...copied, children: { ...copied.children, count: 9 } }, { eid: `${HOME}:3:Text~k1`, text: "Two", from: "One" }, { eid: `${HOME}:3:Text`, text: "Uno", from: "One" }])
    expect(stale.failed).toHaveLength(1)
    expect(stale.changed[HOME]).toContain("Uno")
  })
})
