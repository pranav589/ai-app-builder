import { describe, expect, it } from "vitest"
import { outermostByLine } from "../source"

const el = (line: number, ...children: string[]) => `__jsx(View, { style: { flex: 1 }, __self: this, __source: {fileName: _f, lineNumber: ${line}}}${children.map((c) => `, ${c}`).join("")})`

describe("outermostByLine", () => {
  it("groups what is written in one piece of JSX, loops and render functions included", () => {
    const code = `
      // it's only a comment (
      function Card() { return ${el(3, '"a) b"')} }
      function Home() {
        const s = \`(\${x ? "(" : \`)\`} (\`
        return ${el(8, el(9), `rows.map((r) => (${el(11, "r.name /* ) */")}))`, `__jsx(List, { renderItem: (i) => ${el(13)}, __source: {lineNumber: 12}})`)}
      }
      const Foot = () => ${el(16)}`
    const at = outermostByLine(code)
    expect(new Set([8, 9, 11, 12, 13].map((l) => at.get(l))).size).toBe(1)
    expect(new Set([3, 8, 16].map((l) => at.get(l))).size).toBe(3)
  })
})
