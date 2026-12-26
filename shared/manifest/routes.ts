// Where each manifest screen's file sits in app/. Every placement uses route groups (folders in parentheses), which
// expo-router leaves out of the URL, so a screen is "/<id>" wherever it lives: lib/nav.ts, app/index.tsx and
// notification taps never need to know the nesting.
//
//   main destination          app/(tabs)/<id>.tsx            (drawer apps: app/(drawer)/<id>.tsx)
//   one that hosts a stack    app/(tabs)/(<id>)/<id>.tsx     with the stack's layout beside it
//   pushed within it          app/(tabs)/(<tab>)/<id>.tsx    so the tab bar stays under it
//   within several of them    app/(tabs)/(<a>,<b>)/<id>.tsx  an array group: expo-router puts a copy in each stack,
//                                                            and a push lands in the stack of the tab it came from
//   a top tab of one          app/(tabs)/(<tab>)/(top)/<id>.tsx   with the top tabs' layout beside it, the main
//                                                            destination's own screen first; its stack opens on (top)
//   in a group                app/(<group>)/<id>.tsx         with the group's stack layout beside it
//   anything else             app/<id>.tsx

import type { AppPlan } from "@app/shared/agent/types"

/** What placement reads: a manifest, or a plan before its manifest exists (planPlacement). */
type Placement = {
  navigation: { tabs: string[]; drawer?: boolean }
  screens: Record<string, { presentation: "tab" | "stack" | "modal"; within?: string[]; top?: string; group?: string }>
}

/** The folder the main destinations live in. */
export const mainFolder = (m: Placement) => (m.navigation.drawer ? "app/(drawer)" : "app/(tabs)")

/** The main destinations that have screens pushed within them or top tabs, in navigation order. */
export const stackHosts = (m: Placement) => m.navigation.tabs.filter((tab) => Object.values(m.screens).some((s) => s.within?.includes(tab) || s.top === tab))

/** A main destination's top tabs, its own screen first; empty when it has none. */
export const topTabsOf = (m: Placement, tab: string) => {
  const rest = Object.keys(m.screens).filter((id) => m.screens[id].top === tab)
  return rest.length ? [tab, ...rest] : []
}

/** The folder a main destination's top tabs live in. */
export const topFolder = (m: Placement, tab: string) => `${hostFolder(m, tab)}/(top)`

/** The folder a main destination's own stack lives in. */
export const hostFolder = (m: Placement, tab: string) => `${mainFolder(m)}/(${tab})`

/** The groups screens are put in, sorted. */
export const groupsOf = (m: Placement) => [...new Set(Object.values(m.screens).flatMap((s) => (s.group ? [s.group] : [])))].sort()

export const planPlacement = (plan: AppPlan): Placement => ({
  navigation: { tabs: plan.screens.filter((s) => s.presentation === "tab").map((s) => s.id), drawer: plan.drawer },
  screens: Object.fromEntries(plan.screens.map((s) => [s.id, s])),
})

export function screenFile(m: Placement, id: string): string {
  const s = m.screens[id]
  // In navigation order, so the folder's name doesn't depend on how "within" was written.
  if (s.within) return `${mainFolder(m)}/(${m.navigation.tabs.filter((tab) => s.within?.includes(tab)).join(",")})/${id}.tsx`
  if (s.top) return `${topFolder(m, s.top)}/${id}.tsx`
  if (s.group) return `app/(${s.group})/${id}.tsx`
  if (s.presentation !== "tab") return `app/${id}.tsx`
  if (topTabsOf(m, id).length) return `${topFolder(m, id)}/${id}.tsx`
  return stackHosts(m).includes(id) ? `${hostFolder(m, id)}/${id}.tsx` : `${mainFolder(m)}/${id}.tsx`
}
