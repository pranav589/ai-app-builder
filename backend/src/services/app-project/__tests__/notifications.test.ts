import { beforeEach, describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import { compileForPreview } from "@app/shared/app-project/project"
import { platformFiles } from "@/lib/app-project/templates"
import { dataLayerFiles, type DataLayerMode } from "@/lib/app-project/data-layer"
import { restClient } from "@/lib/app-project/rest-client"
import { supabaseClient } from "@/lib/app-backend/supabase/client"
import { compileManifest } from "@app/shared/manifest/compile"
import { syncManifest } from "@app/shared/manifest/migrate"
import { NOTIFICATIONS_PATH, NOTIFICATIONS_SOURCE } from "@/lib/app-project/notifications"
import { NOTIFICATIONS_EXPORTS, NOTIFICATIONS_PROPS_REFERENCE, PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import { policyGate } from "@/lib/verify/gates/policy"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { renderGate } from "@/lib/verify/gates/render"
import type { AppPlan } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"

const plan: AppPlan = {
  appName: "Habit App",
  summary: "A test app.",
  targetUsers: "Testers.",
  coreFeatures: ["Reminders"],
  navigation: "A single tab.",
  design: { style: "Clean", primaryColor: "#4f46e5", accentColor: "#f59e0b", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111111", cornerRadius: "soft", typography: "System" },
  screens: [{ id: "home", name: "Home", purpose: "Track habits", keyElements: [], navigatesTo: [], presentation: "tab" }],
}

const data = normalizeDataModel({ collections: [], settings: {}, user: { name: "Alex", email: "alex@example.com" } }, "test-hash")

function workspace(screenCode?: string): Workspace {
  const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t", motion: "expressive" }, data)
  return { files: { ...files, ...PLATFORM_KIT_FILES, ...(screenCode ? { "app/home.tsx": screenCode } : {}) } }
}

const SCREEN = `import { useState } from "react"
import { Text } from "react-native"
import { Screen, Button } from "@/kit"
import { useNotificationPermission, useReminders } from "@/notifications"

export default function Home() {
  const permission = useNotificationPermission()
  const [on] = useState(false)
  useReminders("habits", on ? [{ id: "1", title: "Drink water", when: { daily: "20:00" } }] : [], { onOpen: (id) => console.log(id) })
  return (
    <Screen>
      <Text>{permission.status}</Text>
      <Button label="Allow" onPress={() => void permission.request()} />
    </Screen>
  )
}
`

type Scheduled = { identifier: string; content: { title: string; body: string; data: Record<string, unknown> }; trigger: Record<string, unknown> }
type Reminder = { id: string; title: string; when: unknown }
type Module = {
  useReminders: (group: string, reminders: Reminder[], options?: { loading?: boolean; partial?: boolean; onOpen?: (id: string) => void }) => void
  cancelAllReminders: () => Promise<void>
  recordReminders: (records: { id: string }[], rule: Record<string, unknown>) => Reminder[]
  scheduleNotice: (id: string, notice: { title: string; body?: string; seconds?: number }) => Promise<void>
  cancelNotice: (id: string) => Promise<void>
  useNotificationPermission: () => { request: () => Promise<boolean> }
}

/** The module's own code over a fake phone: effects run as soon as they're declared, so calling the hook is one render. */
function loadModule({ granted = true, undecided = false, brokenChannels = false } = {}) {
  const phone = new Map<string, Scheduled>()
  const asked = { times: 0 }
  const alerts: string[] = []
  let handler: unknown
  // Refs outlive a render, so they are handed out by call order within one.
  const refs: { current: unknown }[] = []
  let ref = 0
  let tap: ((response: unknown) => void) | undefined
  const react = {
    useEffect: (fn: () => unknown) => void fn(),
    useRef: (value: unknown) => (refs[ref++] ??= { current: value }),
    useState: (value: unknown) => [value, () => {}],
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  }
  const notifications = {
    SchedulableTriggerInputTypes: { DATE: "date", DAILY: "daily", WEEKLY: "weekly", TIME_INTERVAL: "timeInterval" },
    AndroidImportance: { HIGH: 4 },
    setNotificationHandler: (h: unknown) => void (handler = h),
    getPermissionsAsync: async () => ({ granted: granted && (!undecided || asked.times > 0), canAskAgain: true }),
    requestPermissionsAsync: async () => {
      asked.times++
      return { granted, canAskAgain: false }
    },
    setNotificationChannelAsync: async () => {
      if (brokenChannels) throw new Error("channel calls crash in Expo Go")
      return null
    },
    getAllScheduledNotificationsAsync: async () => [...phone.values()],
    scheduleNotificationAsync: async (n: Scheduled) => void phone.set(n.identifier, n),
    cancelScheduledNotificationAsync: async (id: string) => void phone.delete(id),
    getLastNotificationResponseAsync: async () => null,
    addNotificationResponseReceivedListener: (fn: (response: unknown) => void) => {
      tap = fn
      return { remove() {} }
    },
  }
  const modules: Record<string, unknown> = {
    react,
    "expo-notifications": notifications,
    "expo-constants": { __esModule: true, default: { expoConfig: { slug: "habit-app" } } },
    "react-native": { Alert: { alert: (title: string) => void alerts.push(title) }, AppState: { addEventListener: () => ({ remove() {} }) }, Linking: {}, Platform: { OS: "android" } },
  }
  const exports: Record<string, unknown> = {}
  new Function("require", "module", "exports", "__jsx", "__frag", "React", compileForPreview(NOTIFICATIONS_PATH, NOTIFICATIONS_SOURCE))(
    (name: string) => modules[name],
    { exports },
    exports,
    () => null,
    null,
    react
  )
  const api = exports as unknown as Module
  const { useReminders } = api
  const render: Module["useReminders"] = (...args) => {
    ref = 0
    useReminders(...args)
  }
  return { api, render, phone, asked, alerts, handler, tap: (response: unknown) => tap?.(response) }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const daily = (id: string, time = "08:00"): Reminder => ({ id, title: "Habit " + id, when: { daily: time } })
const ids = (phone: Map<string, Scheduled>) => [...phone.keys()].sort()

describe("useReminders", () => {
  let loaded: ReturnType<typeof loadModule>
  // The first call only reads the permission; the next render sees it and schedules.
  const render = async (group: string, reminders: Reminder[], options?: Parameters<Module["useReminders"]>[2]) => {
    loaded.render(group, reminders, options)
    await settle()
  }
  beforeEach(async () => {
    loaded = loadModule()
    await render("habits", [], { loading: true })
  })

  it("adds, replaces and cancels so the phone matches the list", async () => {
    await render("habits", [daily("a"), daily("b")])
    expect(ids(loaded.phone)).toEqual(["habit-app:habits:a:daily", "habit-app:habits:b:daily"])
    await render("habits", [daily("a", "21:30")])
    expect(ids(loaded.phone)).toEqual(["habit-app:habits:a:daily"])
    expect(loaded.phone.get("habit-app:habits:a:daily")?.trigger).toMatchObject({ type: "daily", hour: 21, minute: 30 })
  })

  it("changes nothing while loading, and cancels nothing while there are more pages", async () => {
    await render("habits", [daily("a"), daily("b")])
    await render("habits", [], { loading: true })
    expect(loaded.phone.size).toBe(2)
    await render("habits", [daily("c")], { partial: true })
    expect(loaded.phone.size).toBe(3)
  })

  it("schedules nothing without permission", async () => {
    loaded = loadModule({ granted: false })
    await render("habits", [daily("a")])
    await render("habits", [daily("a")])
    expect(loaded.phone.size).toBe(0)
  })

  it("skips past dates and unreadable times, and turns weekdays into one notification each", async () => {
    await render("habits", [
      { id: "old", title: "Old", when: { at: "2000-01-01T09:00:00Z" } },
      daily("bad", "25:00"),
      { id: "w", title: "Weekly", when: { weekly: [0, 6, 6, 9], time: "7:05" } },
    ])
    expect(ids(loaded.phone)).toEqual(["habit-app:habits:w:w0", "habit-app:habits:w:w6"])
    // Sunday is 0 in the app and 1 to the phone.
    expect(loaded.phone.get("habit-app:habits:w:w0")?.trigger).toMatchObject({ weekday: 1, hour: 7, minute: 5 })
  })

  it("stays under the phone's limit across groups, and clears everything of this app", async () => {
    await render("habits", Array.from({ length: 50 }, (_, i) => daily("h" + i)))
    await render("tasks", Array.from({ length: 50 }, (_, i) => daily("t" + i)))
    expect(loaded.phone.size).toBe(60)
    loaded.phone.set("other-app:x", { identifier: "other-app:x", content: { title: "", body: "", data: {} }, trigger: {} })
    await loaded.api.cancelAllReminders()
    expect(ids(loaded.phone)).toEqual(["other-app:x"])
  })

  it("acts on a tap once, and only for its own group", async () => {
    const opened: string[] = []
    await render("habits", [daily("a")], { onOpen: (id) => opened.push(id) })
    const response = { notification: { date: 1, request: { identifier: "habit-app:habits:a:daily", content: { data: { group: "habits", id: "a" } } } } }
    loaded.tap(response)
    loaded.tap(response)
    loaded.tap({ notification: { date: 2, request: { identifier: "habit-app:tasks:a:daily", content: { data: { group: "tasks", id: "a" } } } } })
    expect(opened).toEqual(["a"])
  })

  it("asks for permission when the person adds or changes a reminder, once, and never for what was already there", async () => {
    loaded = loadModule({ undecided: true })
    await render("habits", [], { loading: true })
    await render("habits", [daily("a")])
    expect(loaded.asked.times).toBe(0)
    await render("habits", [daily("a", "09:00")])
    expect(loaded.asked.times).toBe(1)
    await render("habits", [daily("a", "09:00")])
    expect(loaded.phone.size).toBe(1)

    loaded = loadModule({ granted: false })
    await render("habits", [])
    await render("habits", [daily("a")])
    await render("habits", [daily("a"), daily("b")])
    expect(loaded.asked.times).toBe(1)
  })

  it("still asks and schedules when the phone's channel calls fail", async () => {
    const broken = loadModule({ undecided: true, brokenChannels: true })
    expect(await broken.api.useNotificationPermission().request()).toBe(true)
    await broken.api.scheduleNotice("rest", { title: "Rest is over", seconds: 90 })
    broken.render("habits", [daily("a")])
    broken.render("habits", [daily("a")])
    await settle()
    expect(ids(broken.phone)).toEqual(["habit-app:habits:a:daily", "habit-app:~notice:rest"])
  })

  it("says why when the phone refuses without asking, so a switch never just flips back", async () => {
    const blocked = loadModule({ granted: false })
    expect(await blocked.api.useNotificationPermission().request()).toBe(false)
    expect(blocked.alerts).toEqual(["Notifications are off"])
    const allowed = loadModule({ undecided: true })
    expect(await allowed.api.useNotificationPermission().request()).toBe(true)
    expect(allowed.alerts).toEqual([])
  })

  it("shows notifications while the app is open", async () => {
    const { handleNotification } = loaded.handler as { handleNotification: () => Promise<unknown> }
    expect(await handleNotification()).toMatchObject({ shouldShowBanner: true })
  })
})

describe("notices", () => {
  it("asks, schedules a timer, replaces it and takes it back", async () => {
    const { api, phone, asked } = loadModule({ undecided: true })
    await api.scheduleNotice("rest", { title: "Rest is over", seconds: 90 })
    await api.scheduleNotice("rest", { title: "Rest is over", seconds: 30 })
    expect(asked.times).toBe(1)
    expect([...phone.values()].map((n) => n.trigger)).toEqual([expect.objectContaining({ type: "timeInterval", seconds: 30 })])
    await api.cancelNotice("rest")
    expect(phone.size).toBe(0)
  })
})

describe("recordReminders", () => {
  const { recordReminders } = loadModule().api
  const when = (record: Record<string, unknown>, rule: Record<string, unknown>) => recordReminders([{ id: "r", ...record }], rule).map((r) => r.when)

  it("repeats daily or on the picked days, several times a day, only while switched on", () => {
    const rule = { time: "time", days: "days", on: "on" }
    expect(when({ time: "08:00", on: true }, rule)).toEqual([{ daily: "08:00" }])
    expect(when({ time: "08:00", on: true, days: "" }, rule)).toEqual([{ daily: "08:00" }])
    expect(when({ time: "08:00", on: true, days: "1,3" }, rule)).toEqual([{ weekly: [1, 3], time: "08:00" }])
    expect(when({ time: "08:00", on: true, days: "Mon, Friday" }, rule)).toEqual([{ weekly: [1, 5], time: "08:00" }])
    expect(when({ time: "08:00", on: false }, rule)).toEqual([])
    expect(when({ on: true }, rule)).toEqual([])
    expect(recordReminders([{ id: "r", time: "08:00, 20:00", on: true } as { id: string }], rule).map((r) => r.id)).toEqual(["r", "r#1"])
  })

  it("fires once before a date, unless the record is done", () => {
    const rule = { date: "due", minutesBefore: 30, skip: "done" }
    expect(when({ due: "2026-05-01T10:00:00.000Z" }, rule)).toEqual([{ at: "2026-05-01T09:30:00.000Z" }])
    expect(when({ due: "2026-05-01T10:00:00.000Z", early: 60 }, { date: "due", minutesBefore: "early" })).toEqual([{ at: "2026-05-01T09:00:00.000Z" }])
    expect(when({ due: "2026-05-01T10:00:00.000Z", done: true }, rule)).toEqual([])
    expect(when({ due: "soon" }, rule)).toEqual([])
  })

  it("fills the record's words into the title and body", () => {
    const [r] = recordReminders([{ id: "r", time: "08:00", name: "Aspirin" } as { id: string }], { time: "time", title: "Time for {name}", body: "{dose}" })
    expect(r).toMatchObject({ title: "Time for Aspirin", body: "" })
  })
})

describe("notifications module", () => {
  it("is a platform kit file with its own exports and props reference", () => {
    expect(PLATFORM_KIT_FILES[NOTIFICATIONS_PATH]).toBe(NOTIFICATIONS_SOURCE)
    for (const name of ["useReminders", "useNotificationPermission", "cancelAllReminders", "Reminder", "ReminderWhen"]) expect(NOTIFICATIONS_EXPORTS).toContain(name)
    expect(NOTIFICATIONS_PROPS_REFERENCE).toContain("export type Reminder")
    expect(NOTIFICATIONS_PROPS_REFERENCE).not.toContain("#region")
  })

  it("type-checks against the real expo-notifications types, with a screen using it", async () => {
    const ws = workspace(SCREEN)
    expect((await typecheckGate(ws, undefined, "notifications-test")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect(policyGate(ws, ["app/home.tsx"]).ok).toBe(true)
  })

  it("mounts in the render gate", async () => {
    const r = await renderGate(workspace(SCREEN), ["app/home.tsx"])
    expect(r.diagnostics).toEqual([])
    expect(r.ok).toBe(true)
  }, 20000)
})

describe("reminders compiled into the root layout", () => {
  const habits = {
    name: "habits",
    label: "Habits",
    fields: [
      { name: "name", type: "string" },
      { name: "times", type: "string" },
      { name: "on", type: "boolean" },
    ],
    access: "private",
    reminder: { time: "times", on: "on", title: "Time for {name}" },
    seed: [],
  }
  const signIn = { id: "sign-in", name: "Sign in", purpose: "Sign in", keyElements: [], navigatesTo: [], presentation: "stack" as const }
  const cases: [string, DataLayerMode, boolean][] = [
    ["a local app", "local", false],
    ["a local app with sign-in", "local", true],
    ["an app on its own REST backend", restClient, true],
    ["an app on Supabase", supabaseClient("app"), true],
  ]
  it.each(cases)("type-checks in %s", async (_name, mode, auth) => {
    const reminderData = normalizeDataModel({ collections: [auth ? habits : { ...habits, access: undefined }], settings: {}, user: { name: "A", email: "a@example.com" } }, "test-hash")
    const appPlan = auth ? { ...plan, screens: [...plan.screens, signIn] } : plan
    const client = mode === "local" ? undefined : mode
    const platform = { ...platformFiles(appPlan, { themes: fallbackThemes(appPlan), activeId: "original", hash: "t" }, reminderData), ...PLATFORM_KIT_FILES }
    const base = { ...platform, ...(client ? client.files({ appSlug: "habit-app", config: client.nowhere }) : {}), ...dataLayerFiles(reminderData, mode, "habit-app") }
    const manifest = syncManifest({ v: 2, screens: [], backend: { provider: "local" }, data: reminderData }, appPlan)
    const files = { ...base, ...compileManifest(manifest, { files: base, queryClientModule: client?.queryClientModule }) }
    expect(files["hooks/useAuth.ts"] !== undefined).toBe(auth)
    expect(files["app/_layout.tsx"]).toContain("<HabitsReminders />")
    const screens = Object.fromEntries(appPlan.screens.map((s) => [`app/${s.id}.tsx`, "export default function Home() {\n  return null\n}\n"]))
    const errors = (await typecheckGate({ files: { ...files, ...screens } }, undefined, "reminders-layout-test")).diagnostics.filter((d) => d.severity === "error")
    expect(errors).toEqual([])
  }, 30000)
})
