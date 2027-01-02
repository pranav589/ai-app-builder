import { describe, expect, it } from "vitest"
import { flowControls, isPlannedFlow, namesControl } from "../flows"
import type { UserFlow } from "../types"

const add: UserFlow = {
  name: "Add",
  steps: [{ open: "habits" }, { press: "add-habit", on: "habits" }, { enter: "Read", field: "habit-name", on: "editor" }, { press: "save-habit", on: "editor" }, { expect: "saved", field: "habit-name" }],
}

describe("flows", () => {
  it("tells a planned flow from one that reads labels", () => {
    expect(isPlannedFlow(add)).toBe(true)
    expect(isPlannedFlow({ name: "Old", steps: [{ open: "habits" }, { tap: "Add habit" }, { see: "Read" }] })).toBe(false)
  })

  it("lists each control once, with its screen", () => {
    expect(flowControls([add, { ...add, name: "Again" }])).toEqual([
      { id: "add-habit", kind: "press", screen: "habits" },
      { id: "habit-name", kind: "enter", screen: "editor" },
      { id: "save-habit", kind: "press", screen: "editor" },
    ])
    expect(flowControls(undefined)).toEqual([])
  })

  it("finds a testID however it is written, and only the whole id", () => {
    for (const code of ['<Button testID="add-habit" />', '<Button testID={"add-habit"} />', '{ icon: "add", testID: "add-habit" }']) expect(namesControl(code, "add-habit")).toBe(true)
    for (const code of ['<Button testID="add-habit-2" />', '<Button label="add-habit" />', ""]) expect(namesControl(code, "add-habit")).toBe(false)
  })

  it("finds a control drawn in a loop, whose testID is a template", () => {
    for (const code of ["<Cell testID={`board-cell-${i}`} />", "<Cell testID={`board-${kind}-${row * 3 + col}`} />"]) expect(namesControl(code, "board-cell-0")).toBe(true)
    for (const code of ["<Cell testID={`row-cell-${i}`} />", "<Cell testID={`${id}`} />", "<Cell testID={`board-cell-${i}-x`} />", '<Cell testID="board-cell-${i}" />']) expect(namesControl(code, "board-cell-0")).toBe(false)
  })
})
