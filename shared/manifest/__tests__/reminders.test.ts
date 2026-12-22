import { describe, expect, it } from "vitest"
import { compileManifest } from "@app/shared/manifest/compile"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"
import type { ReminderRule } from "@app/shared/app-runtime/data-model-types"

const manifest = (fields: Record<string, { type: string }>, reminder?: ReminderRule) =>
  ({
    schemaVersion: 1,
    app: { name: "Habits", slug: "habits" },
    screens: {
      today: { title: "Today", presentation: "stack" },
      "habit-detail": { title: "Habit", presentation: "stack", collection: "habits", params: { id: "string" } },
    },
    navigation: { tabs: [], initial: "today" },
    collections: { habits: { label: "Habits", fields, seed: [], ...(reminder ? { reminder } : {}) } },
  }) as unknown as AppManifest
const declared = manifest({ name: { type: "string" }, dueAt: { type: "date" } }, { date: "dueAt", minutesBefore: 10 })
const files = { "notifications/index.tsx": "", "hooks/useHabits.ts": "" }
const layout = (m: AppManifest, f: Record<string, string> = files) => compileManifest(m, { files: f })["app/_layout.tsx"]

describe("compiled reminders", () => {
  it("schedules a collection by its rule from the root layout, named after the record and opening it", () => {
    const out = layout(declared)
    expect(out).toContain('recordReminders(items, {"date":"dueAt","minutesBefore":10,"title":"{name}"})')
    expect(out).toContain('go("habit-detail", { id })')
    expect(out).toContain("<HabitsReminders />")
  })

  it("finds the screen to open by its name when the manifest doesn't say which collection it is about", () => {
    const m = structuredClone(declared)
    delete m.screens["habit-detail"].collection
    expect(layout(m)).toContain('go("habit-detail", { id })')
  })

  it("works the rule out from the field names when none is declared", () => {
    expect(layout(manifest({ name: { type: "string" }, reminderTime: { type: "string" }, reminderOn: { type: "boolean" } }))).toContain('{"time":"reminderTime","on":"reminderOn","title":"{name}"}')
  })

  it("reminds a signed-in person of their own records only", () => {
    const out = layout(declared, { ...files, "hooks/useAuth.ts": "" })
    expect(out).toContain("user ? items.filter((r) => !r.ownerId || r.ownerId === user.id) : []")
  })

  it("adds nothing without a rule, the data hook or the module, or when the app schedules the collection itself", () => {
    const none = [
      layout(manifest({ name: { type: "string" } })),
      layout(declared, { "notifications/index.tsx": "" }),
      layout(declared, { "hooks/useHabits.ts": "" }),
      layout(declared, { ...files, "app/today.tsx": 'useReminders("habits", [])' }),
    ]
    for (const out of none) expect(out).not.toContain("Reminders")
  })

  it("rejects a rule whose fields or screen don't exist", () => {
    const codes = (rule: ReminderRule) => validateManifest(manifest({ name: { type: "string" }, dueAt: { type: "date" } }, rule)).diagnostics.map((d) => d.code)
    expect(codes({ date: "dueAt" })).toEqual([])
    expect(codes({ date: "name" })).toContain("reminder_rule")
    expect(codes({ date: "dueAt", opens: "nowhere" })).toContain("reminder_screen")
  })
})
