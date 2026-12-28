import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import type { AccessSetting, DataField, ScheduleRule } from "@app/shared/app-runtime/data-model-types"
import { describeScheduleRule, parseScheduleRules, scheduleRuleProblems } from "@app/shared/app-runtime/schedule-rule"
import { dataFromManifest } from "@app/shared/manifest/compile"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"

const collection = (name: string, access: AccessSetting | undefined, fields: DataField[]) => ({ name, access, fields })
const events = collection("events", "private", [
  { name: "name", type: "string" },
  { name: "startsAt", type: "datetime" },
  { name: "day", type: "date" },
  { name: "done", type: "boolean" },
  { name: "status", type: "enum", options: ["open", "closed"] },
  { name: "tags", type: "list" },
])
const all = [events]
const remind: ScheduleRule = { at: { field: "startsAt", minutes: -60 }, notify: { to: ["ownerId"], title: "{name} starts soon" } }
const problems = (rule: ScheduleRule, among = all) => scheduleRuleProblems(rule, events, among).join(" ")

describe("schedule rules", () => {
  it("that can work have no problems", () => {
    expect(problems(remind)).toBe("")
    expect(problems({ at: { field: "day" }, match: { done: false }, set: { status: "closed" } })).toBe("")
    expect(problems({ at: { field: "createdAt", minutes: 1440 }, delete: true })).toBe("")
  })

  it("start from a date, a datetime or when the record was added", () => {
    expect(problems({ ...remind, at: { field: "name" } })).toContain(`"at.field" is "name"`)
    expect(problems({ ...remind, at: { field: "missing" } })).toContain(`"at.field" is "missing"`)
    expect(problems({ ...remind, at: { field: "startsAt", minutes: 1.5 } })).toContain(`whole number of minutes`)
    expect(problems({ ...remind, at: { field: "startsAt", minutes: 60 * 24 * 400 } })).toContain(`at most a year`)
  })

  it("do exactly one thing", () => {
    expect(problems({ at: { field: "day" } })).toContain(`exactly one thing`)
    expect(problems({ ...remind, delete: true })).toContain(`not notify and delete`)
  })

  it("match and set plain fields with values of their type", () => {
    expect(problems({ at: { field: "day" }, set: { tags: "x" } })).toContain(`a list field`)
    expect(problems({ at: { field: "day" }, set: { done: "yes" } })).toContain(`"set.done" must be a boolean`)
    expect(problems({ at: { field: "day" }, set: { status: "gone" } })).toContain(`one of: open, closed`)
    expect(problems({ at: { field: "day" }, match: { nope: 1 }, delete: true })).toContain(`"nope", which is not a field`)
    expect(problems({ at: { field: "day" }, match: { status: "closed" }, set: { status: "closed" } })).toContain(`changes nothing`)
  })

  it("push only in an app with accounts, with texts from its own fields", () => {
    expect(problems(remind, [{ ...events, access: undefined }])).toContain(`need an app people sign in to`)
    expect(problems({ ...remind, notify: { to: ["ownerId"], title: "{actor} is here" } })).toContain(`Use a field of "events"`)
    expect(problems({ ...remind, notify: { to: ["friend.ownerId"], title: "Soon" } })).toContain(`"to" has "friend.ownerId"`)
  })

  it("from the AI keep only what can work", () => {
    const raw = [remind, { at: { field: "name" }, delete: true }, { at: { field: "day", minutes: 0 }, set: { done: true } }, "junk", { delete: true }]
    expect(parseScheduleRules(raw, events, all)).toEqual([remind, { at: { field: "day" }, set: { done: true } }])
    const model = normalizeDataModel({ collections: [{ name: "events", label: "Events", access: "private", fields: events.fields, seed: [], schedule: raw }] }, "h")
    expect(model.collections[0].schedule).toEqual([remind, { at: { field: "day" }, set: { done: true } }])
  })

  it("read in plain words", () => {
    expect(describeScheduleRule(remind, "events")).toBe(`1 hour before startsAt in events, its owner gets “{name} starts soon”.`)
    expect(describeScheduleRule({ at: { field: "day" }, match: { done: false }, set: { status: "closed" } }, "events")).toBe(`At day in events, where done is false, status becomes closed.`)
    expect(describeScheduleRule({ at: { field: "createdAt", minutes: 1440 }, delete: true }, "stories")).toBe(`1 day after being added in stories, the record is deleted.`)
  })
})

describe("schedule rules in a manifest", () => {
  const manifest = (schedule: ScheduleRule) =>
    ({
      schemaVersion: 1,
      app: { name: "Events", slug: "events" },
      screens: {
        list: { title: "Events", presentation: "stack" },
        event: { title: "Event", presentation: "stack", collection: "events", params: { id: "string" } },
      },
      navigation: { tabs: [], initial: "list" },
      collections: {
        events: { label: "Events", access: "private", fields: { name: { type: "string" }, startsAt: { type: "datetime" } }, seed: [], schedule: [schedule] },
      },
    }) as unknown as AppManifest
  const codes = (rule: ScheduleRule) => validateManifest(manifest(rule)).diagnostics.map((d) => d.code)

  it("are checked like the rest of it, a push's tap included", () => {
    expect(codes(remind)).toEqual([])
    expect(codes({ ...remind, at: { field: "name" } })).toEqual(["schedule_rule"])
    expect(codes({ ...remind, notify: { ...remind.notify!, opens: "nowhere" } })).toEqual(["notify_screen"])
  })

  it("reach the data model with a tap that opens the record", () => {
    expect(dataFromManifest(undefined, manifest(remind)).collections[0].schedule).toEqual([{ ...remind, notify: { ...remind.notify, opens: "event" } }])
  })
})
