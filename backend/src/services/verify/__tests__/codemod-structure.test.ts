import { describe, expect, it } from "vitest"
import { applyStructureEdits } from "@/lib/verify/codemod-structure"

const CODE = `export default function Home() {
  const rows = [1]
  return (
    <Stack>
      {/* The title */}
      <Text>Title</Text>
      {open && <Banner />}

      <Card>
        <Button
          label="Go"
        />
      </Card>
      {rows.map((r) => (
        <Row key={r}>
          <Text>{r}</Text>
          <Icon name="x" />
        </Row>
      ))}
    </Stack>
  )
}
`
const STACK = "app/home.tsx:4:Stack"
const CARD = "app/home.tsx:9:Card"
const at = (eid: string, ...indexes: number[]) => indexes.map((index) => ({ eid, index }))
const run = (...edits: Parameters<typeof applyStructureEdits>[1]) => applyStructureEdits(CODE, edits)
const code = (r: ReturnType<typeof run>) => ("code" in r ? r.code : r.error)

describe("applyStructureEdits", () => {
  it("reorders children in place, a comment going with the element below it", () => {
    const r = run({ eid: STACK, children: { count: 4, order: at(STACK, 2, 1, 0, 3) } })
    expect(code(r)).toContain(`    <Stack>
      <Card>
        <Button
          label="Go"
        />
      </Card>
      {open && <Banner />}

      {/* The title */}
      <Text>Title</Text>
      {rows.map(`)
    expect("moved" in r && r.moved).toMatchObject({ [CARD]: "app/home.tsx:5:Card", "app/home.tsx:6:Text": "app/home.tsx:13:Text", "app/home.tsx:10:Button": "app/home.tsx:6:Button" })
  })

  it("moves a child into another container and indents it", () => {
    const r = run({ eid: STACK, children: { count: 4, order: at(STACK, 1, 2, 3) } }, { eid: CARD, children: { count: 1, order: [...at(CARD, 0), ...at(STACK, 0)] } })
    expect(code(r)).toContain(`    <Stack>
      {open && <Banner />}
      <Card>
        <Button
          label="Go"
        />
        {/* The title */}
        <Text>Title</Text>
      </Card>
      {rows.map(`)
  })

  it("moves a child from an element in a prop into the children, as a screen's title out of its header", () => {
    const code = `export default function Home() {
  return (
    <Screen
      header={
        <Row>
          <Back />
          <Text>Add book</Text>
        </Row>
      }
    >
      <Card />
    </Screen>
  )
}
`
    const r = applyStructureEdits(code, [
      { eid: "app/home.tsx:5:Row", children: { count: 2, order: [{ eid: "app/home.tsx:5:Row", index: 0 }] } },
      { eid: "app/home.tsx:3:Screen", children: { count: 1, order: [{ eid: "app/home.tsx:3:Screen", index: 0 }, { eid: "app/home.tsx:5:Row", index: 1 }] } },
    ])
    if ("error" in r) throw new Error(r.error)
    expect(r.code.match(/Add book/g)).toHaveLength(1)
    expect(r.code).toMatch(/<Row>\s*<Back \/>\s*<\/Row>/)
    expect(r.code).toMatch(/<Card \/>\n {6}<Text>Add book<\/Text>\n {4}<\/Screen>/)
    expect(r.where("app/home.tsx:7:Text")).toEqual(["app/home.tsx:11:Text"])
  })

  it("moves a child out of a container that is itself moved", () => {
    const r = run({ eid: STACK, children: { count: 4, order: [...at(STACK, 2), ...at(CARD, 0), ...at(STACK, 0, 1, 3)] } }, { eid: CARD, children: { count: 1, order: [] } })
    expect(code(r)).toContain(`    <Stack>
      <Card></Card>
      <Button
        label="Go"
      />
      {/* The title */}`)
  })

  it("deletes a child nobody lists", () => {
    const out = code(run({ eid: STACK, children: { count: 4, order: at(STACK, 0, 1, 3) } }))
    expect(out).not.toContain("Card")
    expect(out).toContain("rows.map")
  })

  it("refuses to take an element out of the loop whose data it uses", () => {
    const ROW = "app/home.tsx:15:Row"
    expect(run({ eid: ROW, children: { count: 2, order: at(ROW, 1) } }, { eid: STACK, children: { count: 4, order: [...at(STACK, 0, 1, 2, 3), ...at(ROW, 0)] } })).toHaveProperty("error")
  })

  it("writes a duplicate below its original, without the original's key", () => {
    const r = applyStructureEdits(`const a = (
  <Row>
    <Card key="a"><Text>A</Text></Card>
  </Row>
)
`, [{ eid: "app/a.tsx:2:Row", children: { count: 1, order: [...at("app/a.tsx:2:Row", 0), ...at("app/a.tsx:2:Row~k1", 0)] } }])
    expect(code(r)).toContain(`  <Row>
    <Card key="a"><Text>A</Text></Card>
    <Card><Text>A</Text></Card>
  </Row>`)
    expect("where" in r && [r.where("app/a.tsx:3:Text"), r.where("app/a.tsx:3:Text~k1"), r.where("app/a.tsx:3:Text~k2")]).toEqual([["app/a.tsx:3:Text"], ["app/a.tsx:4:Text"], []])
  })

  it("rearranges the inside of a duplicate on its own, and lets children move between it and the original", () => {
    const r = run(
      { eid: STACK, children: { count: 4, order: [...at(STACK, 2), ...at(`${STACK}~k1`, 2), ...at(STACK, 3)] } },
      { eid: CARD, children: { count: 1, order: [...at(CARD, 0), ...at(`${CARD}~k1`, 0)] } },
      { eid: `${CARD}~k1`, children: { count: 1, order: at(STACK, 0) } }
    )
    expect(code(r)).toContain(`    <Stack>
      <Card>
        <Button
          label="Go"
        />
        <Button
          label="Go"
        />
      </Card>
      <Card>
        {/* The title */}
        <Text>Title</Text>
      </Card>
      {rows.map(`)
  })

  it("keeps loops inside a duplicate as they are", () => {
    const out = code(run({ eid: STACK, children: { count: 4, order: [...at(STACK, 0, 1, 2, 3), ...at(`${STACK}~k1`, 3)] } }))
    expect(out.match(/rows\.map\(\(r\) => \(\n {8}<Row key=\{r\}>/g)).toHaveLength(2)
  })

  it("lets an element go into one that was inside it, once that is out", () => {
    const A = "app/a.tsx:1:A"
    const r = applyStructureEdits(`const a = <A>
  <B>
    <C>
      <D />
    </C>
  </B>
</A>
`, [
      { eid: A, children: { count: 1, order: at("app/a.tsx:2:B", 0) } },
      { eid: "app/a.tsx:2:B", children: { count: 1, order: [] } },
      { eid: "app/a.tsx:3:C", children: { count: 1, order: [...at("app/a.tsx:3:C", 0), ...at(A, 0)] } },
    ])
    expect(code(r)).toBe(`const a = <A>
  <C>
    <D />
    <B></B>
  </C>
</A>
`)
  })

  it("ignores what was done inside a duplicate that is gone", () => {
    expect(run({ eid: `${CARD}~k1`, children: { count: 1, order: [] } })).toMatchObject({ code: CODE, moved: {} })
  })

  it("refuses a duplicate whose child was taken out without it knowing", () => {
    expect(run({ eid: STACK, children: { count: 4, order: [...at(STACK, 0, 1, 2, 3), ...at(`${STACK}~k1`, 2), ...at(`${CARD}~k1`, 0)] } })).toHaveProperty("error")
  })

  it("refuses an element inside itself, a stale child count, and a child listed twice", () => {
    expect(run({ eid: CARD, children: { count: 1, order: [...at(CARD, 0), ...at(STACK, 2)] } }, { eid: STACK, children: { count: 4, order: at(STACK, 0, 1, 3) } })).toHaveProperty("error")
    expect(run({ eid: STACK, children: { count: 3, order: at(STACK, 1, 0, 2) } })).toHaveProperty("error")
    expect(run({ eid: STACK, children: { count: 4, order: at(STACK, 0, 0, 1, 2, 3) } })).toHaveProperty("error")
    expect(run({ eid: CARD, children: { count: 1, order: [...at(CARD, 0), ...at(STACK, 0)] } })).toHaveProperty("error")
  })
})
