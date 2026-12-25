import { describe, expect, it } from "vitest"
import type { DataField } from "@app/shared/app-runtime/data-model-types"
import { inferReminderRule, parseReminderRule, reminderRuleProblems } from "@app/shared/app-runtime/reminder-rule"

const fields = (spec: Record<string, DataField["type"]>) => Object.entries(spec).map(([name, type]) => ({ name, type }))

describe("reminder rules", () => {
  it("are worked out from a switch next to a time or a date", () => {
    expect(inferReminderRule(fields({ remindMe: "boolean", time: "string", days: "string" }))).toEqual({ time: "time", days: "days", on: "remindMe" })
    expect(inferReminderRule(fields({ reminder: "boolean", done: "boolean", dueAt: "date" }))).toEqual({ date: "dueAt", on: "reminder", skip: "done" })
  })

  it("are not guessed without a switch, or when a time and a date could mean either", () => {
    expect(inferReminderRule(fields({ time: "string", done: "boolean" }))).toBeUndefined()
    expect(inferReminderRule(fields({ reminderOn: "boolean", time: "string", date: "date" }))).toBeUndefined()
  })

  it("need exactly one of time and date, on fields of the right type", () => {
    const f = fields({ time: "string", due: "date", on: "boolean" })
    expect(reminderRuleProblems({ time: "time", on: "on" }, f)).toEqual([])
    expect(reminderRuleProblems({ on: "on" }, f)).toHaveLength(1)
    expect(reminderRuleProblems({ time: "time", date: "due" }, f)).toHaveLength(1)
    expect(reminderRuleProblems({ time: "due" }, f)[0]).toContain("must name a string field")
    expect(reminderRuleProblems({ date: "due", days: "time" }, f)[0]).toContain('"days" only goes with "time"')
  })

  it("from the AI are dropped when they can't work and cleaned when they can", () => {
    const f = fields({ due: "date" })
    expect(parseReminderRule({ date: "due", minutesBefore: 15, junk: 1, body: " " }, f)).toEqual({ date: "due", minutesBefore: 15 })
    expect(parseReminderRule({ date: "nope" }, f)).toBeUndefined()
    expect(parseReminderRule("daily", f)).toBeUndefined()
  })
})
