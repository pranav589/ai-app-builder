import { describe, expect, it } from "vitest"
import { addedImports, needsTendrilApp, pruneProject, runtimeOf, tendrilAppNeeded, usedPackageRoots } from "../prune"

const BASE_PACKAGE_JSON = JSON.stringify(
  {
    name: "my-app",
    dependencies: {
      expo: "~58.0.25",
      react: "19.3.0",
      "react-native-reanimated": "4.7.1",
      "expo-image-picker": "~58.0.10",
      "expo-location": "~58.0.22",
      "expo-local-authentication": "~58.0.3",
      "expo-notifications": "~58.1.9",
      "expo-haptics": "~58.0.8",
      "expo-image": "~58.0.18",
      "expo-clipboard": "~58.0.4",
      "expo-sharing": "~58.0.23",
      "expo-linking": "~58.0.17",
    },
  },
  null,
  2
)

const BASE_APP_JSON = JSON.stringify(
  { expo: { name: "App", plugins: ["expo-router", "expo-font", "expo-notifications", "expo-local-authentication", "expo-location", "expo-image-picker"] } },
  null,
  2
)

describe("usedPackageRoots", () => {
  it("collects bare package specifiers, mapping subpaths to their package root", () => {
    const files = {
      "app/home.tsx": `import { Ionicons } from "@expo/vector-icons/Ionicons"\nimport { NativeTabs } from "expo-router/native-tabs"\nimport "./local"\nimport { useTheme } from "@/theme"\n`,
    }
    expect(usedPackageRoots(files)).toEqual(new Set(["@expo/vector-icons", "expo-router", "expo-symbols"]))
  })

  it("ignores non-code files", () => {
    expect(usedPackageRoots({ "data/seed.json": `{"x": "expo-location"}` })).toEqual(new Set())
  })

  it("infers expo-symbols from NativeTabs, since its md icons need it natively with no JS import", () => {
    const files = { "app/(tabs)/_layout.tsx": `import { NativeTabs } from "expo-router/native-tabs"\n` }
    expect(usedPackageRoots(files)).toEqual(new Set(["expo-router", "expo-symbols"]))
  })

  it("infers the tab view and pager from top tabs, which load them without an import of their own", () => {
    const files = { "app/(tabs)/(home)/(top)/_layout.tsx": `import TopTabs from "expo-router/js-top-tabs"\n` }
    expect(usedPackageRoots(files)).toEqual(new Set(["expo-router", "react-native-tab-view", "react-native-pager-view"]))
  })
})

describe("needsTendrilApp", () => {
  it("is only for an app using something Expo Go can't run", () => {
    expect(needsTendrilApp({ "app/home.tsx": `import * as Notifications from "expo-notifications"\n` })).toBe(false)
    expect(needsTendrilApp({ "app/home.tsx": `import { useAudioPlayer } from "expo-audio"\n` })).toBe(true)
  })
})

describe("tendrilAppNeeded", () => {
  const audio = `import { useAudioPlayer } from "expo-audio"\nimport Contacts from "expo-contacts"\n`
  it("is 0 for an app Expo Go runs, whatever it imports", () => {
    expect(tendrilAppNeeded({ "app/home.tsx": `import * as Contacts from "expo-contacts"\n` }, { "expo-contacts": "~58.0.7" })).toBe(0)
  })
  it("is 1 for the Tendril app as it was, and 2 once the app uses a catalog package it first carried", () => {
    expect(tendrilAppNeeded({ "app/home.tsx": `import { useAudioPlayer } from "expo-audio"\n` })).toBe(1)
    expect(tendrilAppNeeded({ "app/home.tsx": audio }, { "expo-contacts": "~58.0.7" })).toBe(2)
  })
})

describe("pruneProject", () => {
  it("drops optional packages and their plugins when nothing imports them", () => {
    const files = { "package.json": BASE_PACKAGE_JSON, "app.json": BASE_APP_JSON, "app/home.tsx": `import { View } from "react-native"\n` }
    const pruned = pruneProject(files)
    const pkg = JSON.parse(pruned["package.json"])
    // expo-linking stays: expo-router needs it as a peer even though no screen imports it.
    expect(pkg.dependencies).toEqual({ expo: "~58.0.25", react: "19.3.0", "react-native-reanimated": "4.7.1", "expo-linking": "~58.0.17" })
    const app = JSON.parse(pruned["app.json"])
    expect(app.expo.plugins).toEqual(["expo-router", "expo-font"])
  })

  it("adds a camera, video or map package and its plugin when a screen starts using it, and stays in Expo Go", () => {
    const files = {
      "package.json": BASE_PACKAGE_JSON,
      "app.json": BASE_APP_JSON,
      "app/scan.tsx": `import { CameraView } from "expo-camera"\nimport { VideoView } from "expo-video"\nimport MapView from "react-native-maps"\n`,
    }
    const pruned = pruneProject(files)
    const pkg = JSON.parse(pruned["package.json"])
    expect(pkg.dependencies).toMatchObject({ "expo-camera": "~58.0.14", "expo-video": "~58.0.14", "react-native-maps": "1.29.11" })
    expect(JSON.parse(pruned["app.json"]).expo.plugins).toEqual(expect.arrayContaining(["expo-camera", "expo-video"]))
    expect(needsTendrilApp(files)).toBe(false)
  })

  it("keeps an added package in package.json while a file imports it, and drops it when none does", () => {
    const added = { "date-fns": "4.1.0" }
    const using = { "package.json": BASE_PACKAGE_JSON, "app/home.tsx": `import { format } from "date-fns/format"\n` }
    expect(JSON.parse(pruneProject(using, using, added)["package.json"]).dependencies["date-fns"]).toBe("4.1.0")
    const unused = { "package.json": BASE_PACKAGE_JSON, "app/home.tsx": `import { View } from "react-native"\n` }
    expect(JSON.parse(pruneProject(unused, unused, added)["package.json"]).dependencies).not.toHaveProperty("date-fns")
  })

  it("keeps expo-symbols when a tab layout uses NativeTabs, with no plugin needed", () => {
    const files = {
      "package.json": BASE_PACKAGE_JSON.replace('"expo-linking": "~58.0.17"', '"expo-linking": "~58.0.17", "expo-symbols": "~58.0.5"'),
      "app.json": BASE_APP_JSON,
      "app/(tabs)/_layout.tsx": `import { NativeTabs } from "expo-router/native-tabs"\n<NativeTabs.Trigger.Icon sf={{ default: "house" }} md="home" />\n`,
    }
    const pruned = pruneProject(files)
    const pkg = JSON.parse(pruned["package.json"])
    expect(pkg.dependencies["expo-symbols"]).toBe("~58.0.5")
  })

  it("keeps a package and its plugin when a screen imports it", () => {
    const files = {
      "package.json": BASE_PACKAGE_JSON,
      "app.json": BASE_APP_JSON,
      "app/scan.tsx": `import * as Location from "expo-location"\n`,
    }
    const pruned = pruneProject(files)
    const pkg = JSON.parse(pruned["package.json"])
    expect(pkg.dependencies["expo-location"]).toBe("~58.0.22")
    const app = JSON.parse(pruned["app.json"])
    expect(app.expo.plugins).toContain("expo-location")
  })

  it("leaves core/platform packages alone even though nothing imports them directly", () => {
    const files = { "package.json": BASE_PACKAGE_JSON, "app.json": BASE_APP_JSON, "app/home.tsx": `import { View } from "react-native"\n` }
    const pruned = pruneProject(files)
    const pkg = JSON.parse(pruned["package.json"])
    expect(pkg.dependencies["react-native-reanimated"]).toBe("4.7.1")
  })

  it("computes usage from a separate `usage` file set (screens tracked apart from platform files)", () => {
    const files = { "package.json": BASE_PACKAGE_JSON, "app.json": BASE_APP_JSON }
    const usage = { "app/profile.tsx": `import * as LocalAuthentication from "expo-local-authentication"\n` }
    const pruned = pruneProject(files, usage)
    const pkg = JSON.parse(pruned["package.json"])
    expect(pkg.dependencies["expo-local-authentication"]).toBe("~58.0.3")
    expect(pkg.dependencies["expo-notifications"]).toBeUndefined()
  })

  it("is a no-op when package.json/app.json are absent", () => {
    const files = { "app/home.tsx": `import { View } from "react-native"\n` }
    expect(pruneProject(files)).toEqual(files)
  })

  it("leaves malformed package.json untouched instead of throwing", () => {
    const files = { "package.json": "not json", "app/home.tsx": "" }
    expect(pruneProject(files)["package.json"]).toBe("not json")
  })

  it("drops axios/react-query once a disconnect leaves nothing importing them", () => {
    const connected = JSON.stringify({ dependencies: { react: "19.3.0", axios: "^1.21.1", "@tanstack/react-query": "^5.108.0" } })
    const files = { "package.json": connected, "stores/useTasksStore.ts": `import { create } from "zustand"\n` }
    const pruned = pruneProject(files)
    expect(JSON.parse(pruned["package.json"]).dependencies).toEqual({ react: "19.3.0" })
  })

  it("keeps axios/react-query while lib/api.ts (or a screen) still imports them", () => {
    const connected = JSON.stringify({ dependencies: { react: "19.3.0", axios: "^1.21.1", "@tanstack/react-query": "^5.108.0" } })
    const files = { "package.json": connected, "lib/api.ts": `import axios from "axios"\nimport { useQuery } from "@tanstack/react-query"\n` }
    const pruned = pruneProject(files)
    const deps = JSON.parse(pruned["package.json"]).dependencies
    expect(deps.axios).toBeTruthy()
    expect(deps["@tanstack/react-query"]).toBeTruthy()
  })
})

describe("pruneProject: animation module", () => {
  const withLottie = JSON.stringify({ name: "a", dependencies: { expo: "~58.0.25", "lottie-react-native": "~7.5.0", "@lottiefiles/dotlottie-react": "^0.13.5" } })
  const withoutLottie = JSON.stringify({ name: "a", dependencies: { expo: "~58.0.25" } })
  const module = { "animation/index.tsx": `import LottieView from "lottie-react-native"\n` }

  it("drops the module and both packages when no app file imports it", () => {
    const pruned = pruneProject({ "package.json": withLottie, ...module, "app/home.tsx": `import { View } from "react-native"\n` })
    expect(JSON.parse(pruned["package.json"]).dependencies).toEqual({ expo: "~58.0.25" })
    expect(pruned["animation/index.tsx"]).toBeUndefined()
  })

  it("keeps them when a screen imports @/animation", () => {
    const pruned = pruneProject({ "package.json": withLottie, ...module, "app/home.tsx": `import { Animation } from "@/animation"\n` })
    expect(JSON.parse(pruned["package.json"]).dependencies["lottie-react-native"]).toBe("~7.5.0")
    expect(pruned["animation/index.tsx"]).toBeDefined()
  })

  it("adds the packages to a project built before the module existed", () => {
    const pruned = pruneProject({ "package.json": withoutLottie, ...module, "app/home.tsx": `import { Animation } from "@/animation"\n` })
    const deps = JSON.parse(pruned["package.json"]).dependencies
    expect(deps["lottie-react-native"]).toBe("~7.5.0")
    expect(deps["@lottiefiles/dotlottie-react"]).toBe("^0.13.5")
  })

  it("does not count the module's own imports as use", () => {
    const pruned = pruneProject({ "package.json": withLottie, ...module })
    expect(pruned["animation/index.tsx"]).toBeUndefined()
  })
})

describe("pruneProject: notifications module", () => {
  const pkg = JSON.stringify({ dependencies: { expo: "~58.0.25", "expo-notifications": "~58.1.9" } })
  const module = { "notifications/index.tsx": `import * as Notifications from "expo-notifications"\n` }

  it("drops the module and its package when no app file imports it", () => {
    const pruned = pruneProject({ "package.json": pkg, ...module, "app/home.tsx": `import { View } from "react-native"\n` })
    expect(pruned["notifications/index.tsx"]).toBeUndefined()
    expect(JSON.parse(pruned["package.json"]).dependencies).toEqual({ expo: "~58.0.25" })
  })

  it("keeps them when a screen imports @/notifications, which has no direct package import", () => {
    const pruned = pruneProject({ "package.json": pkg, ...module, "app/home.tsx": `import { useReminders } from "@/notifications"\n` })
    expect(pruned["notifications/index.tsx"]).toBeDefined()
    expect(JSON.parse(pruned["package.json"]).dependencies["expo-notifications"]).toBe("~58.1.9")
  })
})

describe("pruneProject: putting back what a later edit uses", () => {
  const bare = JSON.stringify({ dependencies: { expo: "~58.0.25" } })
  const bareApp = JSON.stringify({ expo: { plugins: ["expo-router"] } })

  it("adds the package and plugin of a capability that was pruned earlier", () => {
    const pruned = pruneProject({ "package.json": bare, "app.json": bareApp, "app/home.tsx": `import * as Notifications from "expo-notifications"\n` })
    expect(JSON.parse(pruned["package.json"]).dependencies["expo-notifications"]).toBe("~58.1.9")
    expect(JSON.parse(pruned["app.json"]).expo.plugins).toEqual(["expo-router", "expo-notifications"])
  })

  it("keeps a plugin's options instead of adding it twice", () => {
    const app = JSON.stringify({ expo: { plugins: [["expo-location", { locationWhenInUsePermission: "Why" }]] } })
    const pruned = pruneProject({ "app.json": app, "app/home.tsx": `import * as Location from "expo-location"\n` })
    expect(pruned["app.json"]).toBe(app)
  })
})

describe("addedImports", () => {
  const pkg = JSON.stringify({ dependencies: { "date-fns": "4.4.0", zustand: "5.0.0", "@scope/pkg": "1.0.0", axios: "1.0.0" } })

  it("lists imports of packages the project added, with their pinned version, once each", () => {
    const files = {
      "package.json": pkg,
      "app/a.tsx": `import { format } from "date-fns/format"\nimport { create } from "zustand"\nimport "@scope/pkg"\nimport "./x"\nimport "@/theme"`,
      "app/b.tsx": `import { format } from "date-fns/format"\nimport { add } from "date-fns"`,
    }
    expect(addedImports(files)).toEqual([
      { spec: "date-fns/format", name: "date-fns", version: "4.4.0" },
      { spec: "@scope/pkg", name: "@scope/pkg", version: "1.0.0" },
      { spec: "date-fns", name: "date-fns", version: "4.4.0" },
    ])
  })

  it("leaves out the optional packages an app has built in, though package.json lists them", () => {
    expect(addedImports({ "package.json": JSON.stringify({ dependencies: { "lottie-react-native": "~7.5.0", "expo-camera": "~58.0.14" } }), "animation/index.tsx": `import LottieView from "lottie-react-native"`, "app/a.tsx": `import { CameraView } from "expo-camera"` })).toEqual([])
  })

  it("ignores an import of something package.json doesn't list, and a broken package.json", () => {
    expect(addedImports({ "package.json": pkg, "app/a.tsx": `import "lodash"` })).toEqual([])
    expect(addedImports({ "package.json": "{", "app/a.tsx": `import "date-fns"` })).toEqual([])
    // A change being checked: package.json isn't rewritten yet, the document's packages say it's added.
    expect(addedImports({ "package.json": pkg, "app/a.tsx": `import "dayjs"` }, { dayjs: "1.11.13" })).toEqual([{ spec: "dayjs", name: "dayjs", version: "1.11.13" }])
  })
})

describe("a catalog package an added package needs", () => {
  const pkg = JSON.stringify({ dependencies: { "react-native-qrcode-svg": "6.3.15", "react-native-svg": "15.16.0" } })

  it("is loaded though no app file imports it", () => {
    expect(addedImports({ "package.json": pkg, "app/a.tsx": `import QRCode from "react-native-qrcode-svg"` }).map((i) => i.spec)).toEqual(["react-native-qrcode-svg", "react-native-svg"])
  })

  it("stays in package.json, unlike an unused added package", () => {
    const files = { "package.json": pkg, "app/a.tsx": "export default () => null" }
    const out = JSON.parse(pruneProject(files, files, { "react-native-qrcode-svg": "6.3.15", "react-native-svg": "15.16.0" })["package.json"]).dependencies
    expect(out["react-native-svg"]).toBe("15.16.0")
    expect(out["react-native-qrcode-svg"]).toBeUndefined()
  })
})

describe("released packages", () => {
  const released = { "toastify-react-native": { version: "7.0.0", since: 6 } }
  const files = { "app/index.tsx": `import { toast } from "toastify-react-native"\nexport default () => null` }
  const packages = { "toastify-react-native": "7.0.0" }

  it("treats a released native package as covered by the Tendril app", () => {
    expect(runtimeOf("toastify-react-native", ["toastify-react-native"])).toBe("store")
    expect(runtimeOf("toastify-react-native", ["toastify-react-native"], released)).toBe("tendril")
  })

  it("asks for the app version that carries the package", () => {
    expect(tendrilAppNeeded(files, packages)).toBe(0)
    expect(tendrilAppNeeded(files, packages, released)).toBe(6)
  })
})

describe("pruneProject: map module", () => {
  const files = { "package.json": JSON.stringify({ dependencies: {} }), "app.json": JSON.stringify({ expo: { plugins: [] } }), "map/index.tsx": `const a = require("@maplibre/maplibre-react-native")\nconst b = require("react-native-maps")\n` }
  const using = { ...files, "app/home.tsx": `import { MapView } from "@/map"\n` }

  it("brings both maps and the build plugin with an app that shows one", () => {
    const out = pruneProject(using)
    expect(Object.keys(JSON.parse(out["package.json"]).dependencies).sort()).toEqual(["@maplibre/maplibre-react-native", "react-native-maps"])
    expect(JSON.parse(out["app.json"]).expo.plugins).toEqual(["@maplibre/maplibre-react-native"])
    expect(pruneProject(files)["map/index.tsx"]).toBeUndefined()
  })

  it("needs the Tendril app that first had it, and none once the last map is gone", () => {
    expect(tendrilAppNeeded(using)).toBe(6)
    expect(tendrilAppNeeded({ ...using, "app/play.tsx": `import { useAudioPlayer } from "expo-audio"\n` })).toBe(6)
    expect(tendrilAppNeeded({ ...files, "app/home.tsx": "" })).toBe(0)
  })
})

describe("pruneProject: live feed module", () => {
  const module = { "package.json": JSON.stringify({ dependencies: {} }), "live-feed/index.ts": `import { AppState } from "react-native"\n` }

  it("ships only with an app that reads a feed", () => {
    expect(pruneProject({ ...module, "hooks/usePrice.ts": `import { usePrice } from "@/hooks/other"\n` })["live-feed/index.ts"]).toBeUndefined()
    expect(pruneProject({ ...module, "hooks/usePrice.ts": `import { useLiveFeed } from "@/live-feed"\n` })["live-feed/index.ts"]).toBeDefined()
  })
})
