import { describe, expect, it } from "vitest"
import { locateErrorFile } from "../locate-error"

const files = {
  "app/index.tsx": `export default function Home() { return null }`,
  "app/error-test.tsx": `const user = undefined\nfunction crash() { return user.notAFunction() }\nthrow new Error("Error test: repeated error")`,
  "components/card.tsx": `export function Card() { return null }`,
  "package.json": `{"notAFunction": 1}`,
}

describe("locateErrorFile", () => {
  it("finds the file by a quoted name in the message", () => {
    expect(locateErrorFile(files, "Cannot read property 'notAFunction' of undefined", null)).toBe("app/error-test.tsx")
  })
  it("finds the file by the whole message when it was thrown from a string", () => {
    expect(locateErrorFile(files, "Error test: repeated error", null)).toBe("app/error-test.tsx")
  })
  it("uses function names from the stack", () => {
    expect(locateErrorFile(files, "boom", "at Card (bundle:1:2)\nat anonymous (bundle:3:4)")).toBe("components/card.tsx")
  })
  it("returns null when nothing in the source matches, and ignores non-code files", () => {
    expect(locateErrorFile({ "package.json": files["package.json"] }, "Cannot read property 'notAFunction' of undefined", null)).toBeNull()
    expect(locateErrorFile(files, "something unrelated", "at nowhere (x)")).toBeNull()
  })
})
