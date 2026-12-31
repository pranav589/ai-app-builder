// An app's own bottom tab bar. The bar is one component the AI writes; the compiler keeps the navigation around it
// (compile.ts), so a redesigned bar can't lose a tab, a route or a screen's bottom padding.

import type { FileMap } from "@app/shared/verify/types"
import type { AppManifest } from "./schema"

/** The file is the switch: with it the app draws its own bar, without it the platform's native one. */
export const TAB_BAR_PATH = "components/AppTabBar.tsx"

/** Generated beside it: the props the bar is given. */
export const TAB_BAR_TYPES_PATH = "lib/tab-bar.ts"

/** The bar's wrapper in the compiled layout, which the render and responsive gates look for. */
export const TAB_BAR_TEST_ID = "app-tab-bar"

/** Whether the app draws its own tab bar (on at least one platform). */
export const hasOwnTabBar = (m: AppManifest, files: FileMap) => files[TAB_BAR_PATH] !== undefined && m.navigation.tabs.length > 0 && !m.navigation.drawer

export const TAB_BAR_TYPES = `import type { AccessibilityRole, AccessibilityState } from "react-native"
import type { IconProps } from "@/kit"

/** One tab, as components/AppTabBar.tsx is given it. */
export type TabBarItem = {
  id: string
  label: string
  icon: IconProps["name"]
  /** The filled version of the icon, for the active tab. */
  activeIcon: IconProps["name"]
  active: boolean
  /** Spread on the tab's Pressable: it opens the tab and names it for screen readers. */
  button: { onPress: () => void; accessibilityRole: AccessibilityRole; accessibilityLabel: string; accessibilityState: AccessibilityState }
}

export type TabBarProps = { tabs: TabBarItem[]; activeIndex: number }
`
