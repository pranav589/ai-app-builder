// The preview's router: expo-router itself, over the compiled app/ files. The host's "reset" opens a route from
// scratch; a new or removed route file rebuilds the route tree, which opens again where the person was.

import * as React from "react"
import * as RN from "react-native-web"
import { ExpoRoot } from "expo-router"

import { ROLES_MODULE } from "@app/shared/manifest/roles"

import { config, createStore, handlers, moduleStore } from "../bridge"
import { requireModule } from "../modules"
import { SimulatedKeyboard } from "../shims/keyboard"
import { useTheme } from "../shims/theme"
import { routeContext } from "./context"
import { restoreOnRebuild, shownHref } from "./root-frame"
import { ErrorBoundary } from "./screens"
import "./exports"

/** "/habit/[id]?id=7" (how the host names a dynamic screen) as the URL it stands for, "/habit/7". */
function hrefToUrl(href: string) {
  const [path, query] = href.split("?")
  const params = new URLSearchParams(query)
  const filled = (path || "/").replace(/\[(?:\.\.\.)?([^\]]+)\]/g, (_, key: string) => {
    const value = params.get(key) ?? ""
    params.delete(key)
    return encodeURIComponent(value)
  })
  const rest = params.toString()
  // A made-up origin: the frame is a srcdoc page, whose own URL can't be a base.
  return new URL((filled.startsWith("/") ? filled : `/${filled}`) + (rest ? `?${rest}` : ""), "http://preview.local")
}

const opened = createStore({ href: config.route, n: 0 })
handlers.reset = (route) => opened.set({ href: route, n: opened.get().n + 1 })
handlers.viewAs = (role) => {
  const roles = requireModule(ROLES_MODULE) as { viewAs?: (role: string | null) => void }
  roles.viewAs?.(role)
  // From the start, where the app decides what someone with this role sees first.
  handlers.reset?.("/")
}

const LINKING = {}

export function RouterRoot() {
  const { modules, version } = React.useSyncExternalStore(moduleStore.subscribe, moduleStore.get)
  const open = React.useSyncExternalStore(opened.subscribe, opened.get)
  const t = useTheme()
  const context = version === 0 ? null : routeContext(modules)
  const key = `${open.n}:${context?.id}`
  // A reset opens its route; a rebuilt route tree (files added or removed) opens the route that was showing.
  const where = React.useRef({ key: "", n: -1, url: hrefToUrl(open.href) })
  if (where.current.key !== key) {
    const rebuilt = where.current.n === open.n && !!shownHref()
    if (rebuilt) restoreOnRebuild()
    where.current = { key, n: open.n, url: hrefToUrl(rebuilt ? shownHref() : open.href) }
  }
  return (
    <RN.View style={{ flex: 1, backgroundColor: t.colors.background }}>
      {context && (
        <ErrorBoundary resetKey={version}>
          <ExpoRoot key={key} context={context as never} location={where.current.url} linking={LINKING} />
        </ErrorBoundary>
      )}
      <SimulatedKeyboard />
    </RN.View>
  )
}
