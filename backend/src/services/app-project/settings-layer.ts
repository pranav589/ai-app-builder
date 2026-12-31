// The app's preferences (units, an alert switch, a threshold), written from the data model's `settings` as one hook that
// every screen shares. Screens are built in parallel, so without it each made up its own: a choice made on the settings
// screen changed nothing on the others.
//
// They belong to the phone, not to an account, so the file is the same with or without a backend and connecting one
// never touches it.

import type { DataModel } from "@app/shared/app-runtime/data-model"
import type { FileMap } from "@app/shared/verify/types"

export const SETTINGS_HOOK = "hooks/useSettings.ts"

/** The alert switches among the stored settings ("rainAlert"). */
export const alertSettings = (files: FileMap): string[] => [...(DEFAULTS.exec(files[SETTINGS_HOOK] ?? "")?.[1] ?? "").matchAll(/^\s*"?(\w*alert\w*)"?: (?:true|false)/gim)].map((m) => m[1])

/** The defaults as written in the hook: what an edit may have added to, so what is there is read from the code. */
const DEFAULTS = /^const DEFAULTS = (\{\n[\s\S]*?\n\})/m

/** The hook, or none for an app that plans no settings or has a "settings" collection, whose own hook has this name. */
export function settingsLayer(data: DataModel, appSlug: string): FileMap {
  // An alert switch starts off, whatever the plan says: turning it on is what asks the phone for permission.
  const defaults = Object.fromEntries(
    Object.entries(data.settings)
      .filter(([, v]) => ["string", "number", "boolean"].includes(typeof v))
      .map(([k, v]) => [k, v === true && /alert|remind|notif/i.test(k) ? false : v])
  )
  if (!Object.keys(defaults).length || data.collections.some((c) => c.name.toLowerCase() === "settings")) return {}
  return {
    [SETTINGS_HOOK]: `import AsyncStorage from "@react-native-async-storage/async-storage"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

const DEFAULTS = ${JSON.stringify(defaults, null, 2)}

export type Settings = typeof DEFAULTS

type State = { settings: Settings; set: (patch: Partial<Settings>) => void }

const useStore = create<State>()(
  persist(
    (set) => ({
      settings: DEFAULTS,
      set: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
    }),
    {
      name: ${JSON.stringify(`${appSlug}:settings`)},
      storage: createJSONStorage(() => AsyncStorage),
      // A setting added after the person saved theirs still gets its default.
      merge: (saved, now) => ({ ...now, settings: { ...now.settings, ...(saved as Partial<State> | undefined)?.settings } }),
    }
  )
)

/** The person's settings, kept on this phone and shared by every screen. */
export function useSettings() {
  return useStore()
}
`,
  }
}

/**
 * What a build adds: the hook for a new app or a plan that brings an app's first settings, and new settings to a hook
 * still exactly as written for `before`. An app that already keeps its settings its own way is left alone.
 */
export function settingsUpdate(existing: FileMap, before: DataModel | undefined, data: DataModel, appSlug: string): FileMap {
  const was = before ? settingsLayer(before, appSlug)[SETTINGS_HOOK] : undefined
  return existing[SETTINGS_HOOK] === was ? settingsLayer(data, appSlug) : {}
}

/** What a request is told about the hook; empty when the app has none of ours. */
export function describeSettings(files: FileMap): string {
  const defaults = DEFAULTS.exec(files[SETTINGS_HOOK] ?? "")?.[1]
  return defaults
    ? `- import { useSettings } from "@/hooks/useSettings": useSettings() -> { settings, set(patch) }, the person's settings, stored on the phone and shared by every screen. Defaults: ${defaults.replace(/\s*\n\s*/g, " ")}. The screen with a setting's control saves it with set({ key: value }), and every screen that setting is about reads it here; never keep a setting in useState or a store of its own. A new one is added to DEFAULTS in that file.`
    : ""
}
