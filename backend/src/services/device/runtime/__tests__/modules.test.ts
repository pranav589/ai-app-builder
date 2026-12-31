import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { SDK_DEPS_DIR } from "../../export"
import { missingImports, projectModules } from "../modules"

const APP_JSON = JSON.stringify({ expo: { name: "Test" } })

describe.skipIf(!fs.existsSync(path.join(SDK_DEPS_DIR, "node_modules", "babel-preset-expo")))("projectModules", () => {
  it("compiles each code file to a CommonJS module the runtime can swap in place", async () => {
    const modules = await projectModules(
      {
        "app.json": APP_JSON,
        "app/index.tsx": `import { View } from "react-native"\nexport default function Index() {\n  return <View />\n}\n`,
        "data/seed.json": `{ "items": [] }`,
        "expo-env.d.ts": "/// <reference types=\"expo/types\" />",
      },
      "android"
    )
    expect(Object.keys(modules).sort()).toEqual(["app/index.tsx", "data/seed.json"])
    expect(modules["app/index.tsx"]).toContain('require("react-native")')
    expect(modules["app/index.tsx"]).toContain("$RefreshReg$")
    expect(modules["data/seed.json"]).toBe(`module.exports = { "items": [] }`)
  })

  it("turns worklets into what Reanimated runs on the UI thread", async () => {
    const modules = await projectModules(
      {
        "app.json": APP_JSON,
        "components/Fade.tsx": `import Animated, { useAnimatedStyle } from "react-native-reanimated"\nexport function Fade() {\n  const style = useAnimatedStyle(() => ({ opacity: 1 }))\n  return <Animated.View style={style} />\n}\n`,
      },
      "ios"
    )
    expect(modules["components/Fade.tsx"]).toContain("__workletHash")
  })

  it("runs the React Compiler when the app turns it on", async () => {
    const files = { "components/Card.tsx": `export function Card({ title }: { title: string }) {\n  return <>{title.toUpperCase()}</>\n}\n` }
    const on = await projectModules({ ...files, "app.json": JSON.stringify({ expo: { experiments: { reactCompiler: true } } }) }, "android")
    const off = await projectModules({ ...files, "app.json": APP_JSON }, "android")
    expect(on["components/Card.tsx"]).toContain("react/compiler-runtime")
    expect(off["components/Card.tsx"]).not.toContain("react/compiler-runtime")
  })

  it("tells React Refresh when a hook's starting state changes shape, or a hook the compiler moves is added", async () => {
    const appJson = JSON.stringify({ expo: { experiments: { reactCompiler: true } } })
    const compile = async (files: Record<string, string>) => projectModules({ "app.json": appJson, ...files }, "android")
    const signature = (code: string) => /_s\(\w+,"([^"]+)"/.exec(code)?.[1]

    const hook = (state: string) => `import { useState } from "react"\nexport function useForecast() {\n  const [state] = useState(${state})\n  return state\n}\n`
    const before = (await compile({ "hooks/useForecast.ts": hook("{ hours: [] }") }))["hooks/useForecast.ts"]
    const after = (await compile({ "hooks/useForecast.ts": hook("{ ahead: [] }") }))["hooks/useForecast.ts"]
    expect(before).toContain("react/compiler-runtime")
    expect(signature(before)).toBeTruthy()
    expect(signature(after)).not.toBe(signature(before))

    const screen = `import { Text } from "react-native"\nimport { useAlerts } from "../hooks/useAlerts"\nexport default function Home({ hours, on }: { hours: number[]; on: boolean }) {\n  const wet = hours.filter((h) => h > 50)\n  useAlerts("rain", on ? wet.map((h) => ({ id: h })) : [])\n  return <Text>{hours.length}</Text>\n}\n`
    expect((await compile({ "app/home.tsx": screen }))["app/home.tsx"]).toMatch(/return\s*\[\w+\.useAlerts\]/)
  })

  it("reads public env vars from expo/virtual/env, which the runtime holds", async () => {
    const modules = await projectModules({ "app.json": APP_JSON, "lib/supabase.ts": `export const URL = process.env.EXPO_PUBLIC_SUPABASE_URL || "https://x.supabase.co"\n` }, "android")
    expect(modules["lib/supabase.ts"]).toContain('require("expo/virtual/env")')
    expect(missingImports(modules)).toEqual([])
  })

  it("serves a file Babel can't compile as a module that throws why, leaving the others intact", async () => {
    const modules = await projectModules(
      {
        "app.json": APP_JSON,
        "app/index.tsx": `import { View } from "react-native"\nimport { View } from "react-native"\nexport default () => <View />\n`,
        "app/other.tsx": `export default () => null\n`,
      },
      "android"
    )
    expect(modules["app/index.tsx"]).toMatch(/^throw new SyntaxError\("app\/index\.tsx: Identifier 'View' has already been declared/)
    expect(modules["app/other.tsx"]).toContain("exports.default")
  })
})

describe("missingImports", () => {
  it("accepts what the runtime holds, added package bundles and package fonts", () => {
    expect(
      missingImports({
        "app/index.js": `require("react-native"); require("zustand/middleware"); require("date-fns"); require("@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf"); require("@/data/seed.json")`,
        "_packages/date-fns.js": "module.exports = {}",
      })
    ).toEqual([])
  })

  it("names packages the runtime lacks and the project's own non-code files", () => {
    expect(missingImports({ "app/index.js": `require("left-pad"); require("../assets/logo.png")` })).toEqual(["../assets/logo.png", "left-pad"])
  })
})
