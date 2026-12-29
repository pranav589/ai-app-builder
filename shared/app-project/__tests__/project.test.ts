import { describe, expect, it } from "vitest"
import { autoImport, checkFile, fixLibImports, fixSeedAccess, importersOf, isAllowedImport, screenPath } from "@app/shared/app-project/project"

describe("screenPath", () => {
  it("puts tab screens in the (tabs) group", () => {
    expect(screenPath({ id: "home", presentation: "tab" })).toBe("app/(tabs)/home.tsx")
  })

  it("puts stack and modal screens directly under app/", () => {
    expect(screenPath({ id: "details", presentation: "stack" })).toBe("app/details.tsx")
    expect(screenPath({ id: "settings", presentation: "modal" })).toBe("app/settings.tsx")
  })
})

describe("autoImport", () => {
  it("adds an import for a well-known hook that's used but not imported", () => {
    const code = `export default function Home() {\n  const [n, setN] = useState(0)\n  return null\n}`
    const out = autoImport(code)
    expect(out).toContain(`import { useState } from "react"`)
  })

  it("drops an appended import that a later edit added again", () => {
    const code = `import { useRouter } from "expo-router";\nimport { View } from "react-native";\nimport { createStyles } from "@/theme";; import { View } from "react-native"\nexport default function A() {\n  return <View />\n}`
    const out = autoImport(code)
    expect(out.match(/import \{ View \}/g)).toHaveLength(1)
    expect(out.split("\n")).toHaveLength(code.split("\n").length)
    expect(out).toContain(`import { createStyles } from "@/theme";`)
  })

  it("does nothing when everything used is already imported or declared", () => {
    const code = `import { useState } from "react"\nexport default function Home() {\n  const [n] = useState(0)\n  return null\n}`
    expect(autoImport(code)).toBe(code)
  })

  it("merges into an existing import from the same module", () => {
    const code = `import { useState } from "react"\nexport default function Home() {\n  const [n] = useState(0)\n  useEffect(() => {}, [])\n  return null\n}`
    const out = autoImport(code)
    expect(out).toContain(`import { useState, useEffect } from "react"`)
  })

  it("adds a default import for a local component export", () => {
    const code = `export default function Home() {\n  return <Card />\n}`
    const out = autoImport(code, { Card: { module: "@/components/card", isDefault: true } })
    expect(out).toContain(`import Card from "@/components/card"`)
  })

  it("imports a missing Animated from Reanimated when the file already uses Reanimated", () => {
    const code = `import { useSharedValue } from "react-native-reanimated"\nexport default function Home() {\n  const x = useSharedValue(0)\n  return <Animated.View />\n}`
    const out = autoImport(code)
    expect(out).toContain(`import Animated from "react-native-reanimated"`)
    expect(out).not.toContain(`import { Animated } from "react-native"`)
  })

  it("still imports React Native's Animated in a file without Reanimated", () => {
    const code = `export default function Home() {\n  return <Animated.View />\n}`
    expect(autoImport(code)).toContain(`import { Animated } from "react-native"`)
  })

  it("leaves an explicit Reanimated default import alone", () => {
    const code = `import Animated, { useSharedValue } from "react-native-reanimated"\nexport default function Home() {\n  const x = useSharedValue(0)\n  return <Animated.View />\n}`
    expect(autoImport(code)).toBe(code)
  })

  it("never changes the line count, so preview eids match the stored file", () => {
    const cases = [
      `export default function Home() {
  const [n] = useState(0)
  return <View />
}`,
      `import { Text } from "@/kit"

export default function Home() {
  const [n] = useState(0)
  return <View />
}`,
      `import {
  useState,
} from "react"
export default function Home() {
  useEffect(() => {}, [])
  return <View />
}`,
    ]
    for (const code of cases) {
      const out = autoImport(code)
      expect(out).not.toBe(code)
      expect(out.split("\n").length).toBe(code.split("\n").length)
      expect(out.split("\n").at(-2)).toBe(code.split("\n").at(-2))
    }
    expect(autoImport(cases[2])).toContain("useState, useEffect")
  })

  it("doesn't import a name already declared locally", () => {
    const code = `function useState() { return 1 }\nexport default function Home() {\n  return useState()\n}`
    expect(autoImport(code)).toBe(code)
  })
})

describe("fixLibImports", () => {
  const files = { "lib/nav.ts": "", "components/Card.tsx": "", "app/today.tsx": "" }

  it("rewrites an unresolved @/X to @/lib/X when that exists", () => {
    const code = `import { go } from "@/nav"
import { Card } from "@/components/Card"`
    expect(fixLibImports("app/today.tsx", code, files)).toBe(`import { go } from "@/lib/nav"
import { Card } from "@/components/Card"`)
  })

  it("leaves imports that resolve, or that have no lib/ counterpart, alone", () => {
    const code = `import { x } from "@/missing"
import { go } from "@/lib/nav"`
    expect(fixLibImports("app/today.tsx", code, files)).toBe(code)
  })
})

describe("fixSeedAccess", () => {
  const files = { "data/seed.json": JSON.stringify({ hash: "h", collections: { habits: [], logs: [] }, settings: {} }) }

  it("reads collections through .collections, whatever the import is called", () => {
    const code = `import data from "@/data/seed.json"
const a = data.habits
const b = data.collections.logs
const c = data.settings`
    expect(fixSeedAccess(code, files)).toBe(`import data from "@/data/seed.json"
const a = data.collections.habits
const b = data.collections.logs
const c = data.settings`)
  })

  it("leaves files that don't import the seed alone", () => {
    const code = "const a = data.habits"
    expect(fixSeedAccess(code, files)).toBe(code)
  })
})

describe("checkFile", () => {
  const files = { "app/home.tsx": "" }

  it("passes a clean screen file", () => {
    const code = `import { View } from "react-native"\nexport default function Home() {\n  return <View />\n}`
    expect(checkFile("app/home.tsx", code, files)).toEqual([])
  })

  it("flags a syntax error", () => {
    const problems = checkFile("app/home.tsx", "export default function( {", files)
    expect(problems[0]).toMatch(/Syntax error/)
  })

  it("flags a missing default export on a route file", () => {
    const problems = checkFile("app/home.tsx", "export function Home() { return null }", files)
    expect(problems).toContain("The file must have a default export (the screen component).")
  })

  it("flags a package outside the allow-list", () => {
    const code = `import { something } from "left-pad"\nexport default function Home() { return null }`
    const problems = checkFile("app/home.tsx", code, files)
    expect(problems.some((p) => p.includes(`Package "left-pad" is not available`))).toBe(true)
  })

  it("flags an unresolved project import", () => {
    const code = `import { Thing } from "@/components/missing"\nexport default function Home() { return null }`
    const problems = checkFile("app/home.tsx", code, files)
    expect(problems.some((p) => p.includes("does not resolve to a file"))).toBe(true)
  })

  it("allows the platform module without resolving it", () => {
    const code = `import { useTheme } from "@/theme"\nexport default function Home() { return null }`
    expect(checkFile("app/home.tsx", code, files)).toEqual([])
  })

  it("allows zustand, axios and react-query, the packages the AI uses for state and data", () => {
    const code = `import { create } from "zustand"\nimport axios from "axios"\nimport { useQuery } from "@tanstack/react-query"\nexport default function Home() { return null }`
    expect(checkFile("app/home.tsx", code, files)).toEqual([])
  })

  it("flags more than two hard-coded colors", () => {
    const code = `export default function Home() {\n  const a = "#ff0000"\n  const b = "#00ff00"\n  const c = "#0000ff"\n  return null\n}`
    const problems = checkFile("app/home.tsx", code, files)
    expect(problems.some((p) => p.includes("hard-coded colors"))).toBe(true)
  })

  it("allows pure black/white literals without counting them", () => {
    const code = `export default function Home() {\n  const a = "#ffffff"\n  const b = "#000000"\n  return null\n}`
    expect(checkFile("app/home.tsx", code, files)).toEqual([])
  })
})

describe("isAllowedImport", () => {
  it("allows built-in packages and an added package with any subpath, nothing else", () => {
    const added = { "date-fns": "4.1.0", "@scope/pkg": "1.0.0" }
    expect(isAllowedImport("zustand")).toBe(true)
    expect(isAllowedImport("date-fns")).toBe(false)
    expect(isAllowedImport("date-fns", added)).toBe(true)
    expect(isAllowedImport("date-fns/format", added)).toBe(true)
    expect(isAllowedImport("@scope/pkg/deep/file", added)).toBe(true)
    expect(isAllowedImport("@scope/other", added)).toBe(false)
    expect(isAllowedImport("lodash", added)).toBe(false)
  })
})


describe("importersOf", () => {
  const files = {
    "app/search.tsx": `import { posterUrl } from "@/components/poster"`,
    "app/detail.tsx": `import { x } from "../components/other"`,
    "components/other.ts": `export const x = 1`,
    "app/plain.tsx": `import { View } from "react-native"`,
  }
  it("finds the files importing a changed file, by alias or relative path", () => {
    expect(importersOf(["components/other.ts"], files)).toEqual(["app/detail.tsx"])
  })
  it("finds the importers of a deleted file", () => {
    expect(importersOf(["components/poster.ts"], files)).toEqual(["app/search.tsx"])
  })
})
