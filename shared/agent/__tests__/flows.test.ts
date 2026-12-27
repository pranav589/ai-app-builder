import { describe, expect, it } from "vitest"
import { savedTextsToFind, withoutEchoes } from "../flows"
import type { UserFlow } from "../types"

const flow = (steps: UserFlow["steps"]): UserFlow => ({ name: "f", steps })

describe("withoutEchoes", () => {
  it("drops a see of a label the flow tapped, and keeps every other step", () => {
    expect(withoutEchoes([{ open: "home" }, { tap: "History" }, { see: "history" }, { see: "Ran 5 km" }])).toEqual([{ open: "home" }, { tap: "History" }, { see: "Ran 5 km" }])
    expect(withoutEchoes([{ see: "History" }, { tap: "History" }])).toEqual([{ see: "History" }, { tap: "History" }])
  })
})

describe("savedTextsToFind", () => {
  it("looks for nothing after a search: what's typed into a search field isn't kept", () => {
    const search = { name: "Search", steps: [{ open: "search" }, { type: "Dune", into: "Search movies" }, { tap: "Search" }, { see: "Dune" }] }
    expect(savedTextsToFind(search)).toEqual([])
    const filterThenAdd = { name: "Add", steps: [{ type: "gym", into: "Filter" }, { type: "Leg day", into: "Workout name" }, { tap: "Save" }] }
    expect(savedTextsToFind(filterThenAdd)).toEqual(["Leg day"])
  })

  it("asks a flow that stops at its Save tap to find what it typed again, longest first and without bare numbers", () => {
    const log = flow([{ open: "week" }, { tap: "Log workout" }, { type: "Push Day", into: "Workout name" }, { type: "Bench Press", into: "Exercise" }, { type: "3", into: "Sets" }, { tap: "Save workout" }])
    expect(savedTextsToFind(log)).toEqual(["Bench Press", "Push Day"])
  })

  it("asks nothing of a flow that already reopens a screen and sees the text there", () => {
    const proven = flow([{ open: "habits" }, { type: "Read", into: "Habit name" }, { tap: "Save habit" }, { open: "habits" }, { see: "Read" }])
    expect(savedTextsToFind(proven)).toEqual([])
  })

  it("still asks when the flow only saw the text before leaving the screen", () => {
    const unproven = flow([{ open: "habits" }, { type: "Read", into: "Habit name" }, { tap: "Save habit" }, { see: "Read" }])
    expect(savedTextsToFind(unproven)).toEqual(["Read"])
  })

  it("asks nothing of a flow that removes what it made", () => {
    const remove = flow([{ open: "habits" }, { type: "Stretch", into: "Habit name" }, { tap: "Save habit" }, { tap: "Delete habit" }, { tap: "Delete" }, { notSee: "Stretch" }])
    expect(savedTextsToFind(remove)).toEqual([])
  })

  it("asks nothing of a flow that checks a refusal", () => {
    const wrongCode = flow([{ open: "groups" }, { tap: "Join" }, { type: "NOTREAL1", into: "Invite code" }, { tap: "Join group" }, { see: "Code not found" }])
    expect(savedTextsToFind(wrongCode)).toEqual([])
  })

  it("asks nothing of a search, which types without saving", () => {
    expect(savedTextsToFind(flow([{ open: "library" }, { type: "Squat", into: "Search" }, { see: "Back Squat" }]))).toEqual([])
    expect(savedTextsToFind(flow([{ open: "library" }, { tap: "Legs" }, { see: "Back Squat" }]))).toEqual([])
  })
})
