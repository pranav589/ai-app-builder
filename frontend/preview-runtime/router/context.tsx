// expo-router finds routes through a require.context over app/. The preview builds one from the compiled files:
// each route module is a stable wrapper (screens.tsx liveRoute) that loads the file's current code when it draws.

import * as React from "react"

import { RootFrame } from "./root-frame"
import { NotFound, liveRoute } from "./screens"
import { PreviewStack } from "./stack"

type RouteModule = { default: React.ComponentType<object> }
export type RouteContext = ((key: string) => RouteModule) & { keys(): string[]; resolve(key: string): string; id: string }

const CODE_EXT = /\.(tsx|ts|jsx|js)$/
const isRootLayout = (key: string) => /^\.\/_layout\.\w+$/.test(key)

function DefaultRootLayout() {
  return <PreviewStack screenOptions={{ headerShown: false }} />
}

// One wrapper per file for the life of the frame, so a rebuilt context hands expo-router the same components.
const wrappers = new Map<string, React.ComponentType<object>>()
function wrapper(key: string, make: () => React.ComponentType<object>) {
  let w = wrappers.get(key)
  if (!w) wrappers.set(key, (w = make()))
  return w
}

function routeModule(key: string, file: string | null): RouteModule {
  if (isRootLayout(key)) {
    const Layout = file ? wrapper(file, () => liveRoute(file, "layout")) : DefaultRootLayout
    return { default: wrapper(`root:${file}`, () => () => <RootFrame layout={Layout} />) }
  }
  if (!file) return { default: NotFound }
  return { default: wrapper(file, () => liveRoute(file, /\/_layout\.\w+$/.test(file) ? "layout" : "screen")) }
}

let last: { signature: string; context: RouteContext } | null = null
let seq = 0

/** The context keeps its identity while the set of app/ files stays the same: an edit to a file then leaves the route tree, and where the person is in it, alone. */
export function routeContext(modules: Record<string, string>): RouteContext {
  const files = Object.keys(modules)
    .filter((f) => f.startsWith("app/") && CODE_EXT.test(f))
    .sort()
  const signature = files.join("\n")
  if (last?.signature === signature) return last.context

  const routes = new Map<string, RouteModule>()
  for (const file of files) {
    const key = "./" + file.slice(4)
    routes.set(key, routeModule(key, file))
  }
  if (![...routes.keys()].some(isRootLayout)) routes.set("./_layout.tsx", routeModule("./_layout.tsx", null))
  if (![...routes.keys()].some((k) => /^\.\/\+not-found\.\w+$/.test(k))) routes.set("./+not-found.tsx", routeModule("./+not-found.tsx", null))

  const load = (key: string) => {
    const mod = routes.get(key)
    if (!mod) throw new Error(`No route file ${key}`)
    return mod
  }
  const context: RouteContext = Object.assign(load, { keys: () => [...routes.keys()], resolve: (key: string) => key, id: `app-${++seq}` })
  last = { signature, context }
  return context
}
