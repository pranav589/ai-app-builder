// Wraps the app's root layout inside expo-router's navigation container: the app sees the drawn phone's safe area,
// navigation chrome takes the app's theme colours, and the host hears which route is showing.

import * as React from "react"
import { DefaultTheme, ThemeProvider, useGlobalSearchParams, useNavigation, useNavigationContainerRef, usePathname } from "expo-router"

import { post } from "../bridge"
import { useTheme } from "../shims/theme"
import { INSETS, InsetsContext, SafeAreaFrameContext, initialWindowMetrics } from "../shims/ui"

type RootState = ReturnType<ReturnType<typeof useNavigationContainerRef>["getRootState"]>

let reported = ""
let shown = ""
let lastState: RootState | undefined
let restore: RootState | undefined

/** The route showing, with its params: where a rebuilt route tree opens. */
export const shownHref = () => shown
/** A rebuilt route tree (a route file added or removed) takes back the whole navigation state, back stack included. */
export function restoreOnRebuild() {
  restore = lastState
}

function RouteReporter() {
  const pathname = usePathname()
  const params = useGlobalSearchParams()
  const ref = useNavigationContainerRef()
  // The root layout's own navigation: its navigator is mounted by the time this runs, unlike the container ref's.
  const navigation = useNavigation()
  React.useEffect(() => {
    if (restore) navigation.dispatch({ type: "RESET", payload: restore })
    restore = undefined
    return ref.addListener("state", () => (lastState = ref.current?.getRootState() ?? lastState))
  }, [ref, navigation])
  const query = new URLSearchParams(params as Record<string, string>).toString()
  React.useEffect(() => {
    shown = pathname + (query ? `?${query}` : "")
    if (pathname === reported) return
    reported = pathname
    post({ kind: "route", pathname })
  }, [pathname, query])
  return null
}

export function RootFrame({ layout: Layout }: { layout: React.ComponentType<object> }) {
  const t = useTheme()
  // Cards, tab scenes and headers the app doesn't style are drawn in its theme, not React Navigation's grey.
  const theme = React.useMemo(
    () => ({
      dark: t.dark,
      colors: { primary: t.colors.primary, background: t.colors.background, card: t.colors.surface, text: t.colors.text, border: t.colors.border, notification: t.colors.danger },
      fonts: DefaultTheme.fonts,
    }),
    [t]
  )
  // expo-router's web build gives the app a zero safe area and frame: the preview's are the phone's.
  return (
    <InsetsContext.Provider value={INSETS}>
      <SafeAreaFrameContext.Provider value={initialWindowMetrics.frame}>
        <ThemeProvider value={theme}>
          <RouteReporter />
          <Layout />
        </ThemeProvider>
      </SafeAreaFrameContext.Provider>
    </InsetsContext.Provider>
  )
}
