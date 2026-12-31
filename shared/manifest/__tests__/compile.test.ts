import { describe, expect, it } from "vitest"
import { transform } from "sucrase"
import { compileManifest, homeScreenId, NATIVE_INTENT_PATH } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"
import { screenFile } from "@app/shared/manifest/routes"

const manifest: AppManifest = {
  schemaVersion: 1,
  app: { name: "Habit Tracker", slug: "habit-tracker" },
  screens: {
    home: { title: "Home", presentation: "tab", icon: "home-outline" },
    profile: { title: "Profile", presentation: "tab", icon: "person-outline" },
    "habit-detail": { title: "Habit", presentation: "stack", params: { id: "string" }, collection: "habits" },
    "add-habit": { title: "Add Habit", presentation: "modal" },
  },
  navigation: { tabs: ["home", "profile"], initial: "home" },
  collections: {
    habits: {
      label: "Habits",
      fields: { title: { type: "string" }, streak: { type: "number" } },
      seed: [{ id: "h1", title: "Drink water", streak: 3 }],
    },
  },
  allowedPackages: ["react", "react-native"],
}

describe("compileManifest", () => {
  const out = compileManifest(manifest)

  it("writes exactly the compiler-owned paths (plus the tabs layout, since this manifest has tabs)", () => {
    expect(Object.keys(out).sort()).toEqual(["app/(tabs)/_layout.tsx", "app/_layout.tsx", "app/index.tsx", "data/types.ts", "lib/nav.ts"])
  })

  it("omits the tabs layout when there are no tabs", () => {
    const noTabs = compileManifest({ ...manifest, navigation: { tabs: [], initial: "habit-detail" } })
    expect(Object.keys(noTabs)).not.toContain("app/(tabs)/_layout.tsx")
  })

  it("app/_layout.tsx lists every modal screen and nothing else", () => {
    const code = out["app/_layout.tsx"]
    expect(code).toContain('<Stack.Screen name="add-habit" options={{ presentation: "modal" }} />')
    expect(code).not.toContain("habit-detail")
    expect(code).not.toContain("home")
  })

  it("app/_layout.tsx drops the top inset in an iOS modal sheet, which already sits below the status bar", () => {
    const code = out["app/_layout.tsx"]
    expect(code).toContain("screenLayout={sheetLayout}")
    expect(code).toContain(
      'Platform.OS === "ios" && options.presentation === "modal"',
    )
    expect(() =>
      transform(code, {
        transforms: ["typescript", "jsx"],
        jsxRuntime: "automatic",
      }),
    ).not.toThrow()
    const noModals = compileManifest({
      ...manifest,
      screens: {
        home: manifest.screens.home,
        profile: manifest.screens.profile,
      },
    })["app/_layout.tsx"]
    expect(noModals).not.toContain("sheetLayout")
    expect(noModals).toContain('import { useEffect } from "react"')
  })

  it("app/_layout.tsx wraps the app in GestureHandlerRootView, without which a device build ignores every gesture", () => {
    const code = out["app/_layout.tsx"]
    expect(code).toContain('import { GestureHandlerRootView } from "react-native-gesture-handler"')
    expect(code.indexOf("<GestureHandlerRootView")).toBeLessThan(code.indexOf("<ThemeProvider>"))
  })

  it("app/(tabs)/_layout.tsx lists tabs in manifest order with their icons", () => {
    const code = out["app/(tabs)/_layout.tsx"]
    const homeIdx = code.indexOf('name="home"')
    const profileIdx = code.indexOf('name="profile"')
    expect(homeIdx).toBeGreaterThanOrEqual(0)
    expect(profileIdx).toBeGreaterThan(homeIdx)
    expect(code).toContain('sf={{ default: "house"')
  })

  it("app/(tabs)/_layout.tsx turns off iOS automatic content insets only, since the kit pads for the safe areas and Android needs its own", () => {
    const code = out["app/(tabs)/_layout.tsx"]
    expect(code).toContain('const IOS = Platform.OS === "ios"')
    expect(code.match(/disableAutomaticContentInsets=\{IOS\}/g)).toHaveLength(2)
  })

  it("app/(tabs)/_layout.tsx hides the tab bar while the Android keyboard is open", () => {
    const code = out["app/(tabs)/_layout.tsx"]
    expect(code).toMatch(/<NativeTabs [^>]*hidden=\{keyboardOpen\}/)
    expect(code).toContain('Keyboard.addListener("keyboardDidShow"')
    expect(code).toContain("if (IOS) return")
  })

  it("app/index.tsx redirects to the initial screen", () => {
    expect(out["app/index.tsx"]).toContain('href="/home"')
  })

  it("lib/nav.ts types params per screen and gives a non-tab screen's params as required", () => {
    const code = out["lib/nav.ts"]
    expect(code).toContain('"home": undefined')
    expect(code).toContain('"habit-detail": { "id": string }')
    expect(code).toContain("export function go(")
    expect(code).toContain("export function useParams<")
  })

  it("data/types.ts has a type for each collection", () => {
    expect(out["data/types.ts"]).toContain("export type Habit = {")
  })

  it("every compiler-written file starts with the generated-file header (data/types.ts has its own, shared with lib/app-project/templates.ts's generator)", () => {
    for (const [path, code] of Object.entries(out)) {
      if (path === "data/types.ts") expect(code.startsWith("// Generated from")).toBe(true)
      else expect(code.startsWith("// @generated")).toBe(true)
    }
  })
})

describe("compileManifest sign-in", () => {
  const withSignIn: AppManifest = {
    ...manifest,
    screens: { ...manifest.screens, "sign-in": { title: "Sign in", presentation: "stack" } },
    navigation: { tabs: ["home", "profile"], initial: "sign-in" },
  }
  const files = { "hooks/useAuth.ts": "", "stores/useAuthStore.ts": "" }
  const index = (m: AppManifest, opts = {}) => compileManifest(m, { files, ...opts })["app/index.tsx"]

  it("sends a signed-out person to sign-in and a signed-in one into the app, even when sign-in is the initial screen", () => {
    expect(index(withSignIn)).toContain('const HOME = "/home"')
    expect(index(withSignIn)).toContain('href={user ? HOME : "/sign-in"}')
    expect(homeScreenId(index(withSignIn))).toBe("home")
  })

  it("waits for the stored sign-in only while there is no backend", () => {
    expect(index(withSignIn)).toContain("useAuthStore.persist.hasHydrated()")
    expect(index(withSignIn, { queryClientModule: "@/lib/supabase" })).not.toContain("useAuthStore")
  })

  it("finds a sign-in screen that declares a param", () => {
    const stray: AppManifest = { ...withSignIn, screens: { ...withSignIn.screens, "sign-in": { title: "Sign in", presentation: "stack", params: { id: "string" } } } }
    expect(index(stray)).toContain('href={user ? HOME : "/sign-in"}')
    expect(index(stray)).toContain('const HOME = "/home"')
  })

  it("checks the sign-in at launch when every screen declares an id param", () => {
    const id = { id: "string" as const }
    const stack = (title: string) => ({ title, presentation: "stack" as const, params: id })
    const all: AppManifest = {
      ...withSignIn,
      screens: { "task-detail": stack("Task detail"), tasks: stack("Tasks"), profile: stack("Profile"), "sign-in": stack("Sign in") },
      navigation: { tabs: [], initial: "sign-in" },
    }
    expect(index(all)).toContain('const HOME = "/tasks"')
    expect(index(all)).toContain('href={user ? HOME : "/sign-in"}')
  })

  it("doesn't take a screen for sign-in because its name starts like one", () => {
    const lookalikes: AppManifest = {
      ...withSignIn,
      screens: { "author-detail": { title: "Author", presentation: "stack", params: { id: "string" } }, "log-insulin": { title: "Log insulin", presentation: "stack" }, ...withSignIn.screens },
    }
    expect(index(lookalikes)).toContain('href={user ? HOME : "/sign-in"}')
    const { "sign-in": _, ...without } = lookalikes.screens
    expect(index({ ...lookalikes, screens: without, navigation: { tabs: ["home", "profile"], initial: "home" } })).toContain('href="/home"')
  })

  it("keeps a welcome screen as the way in", () => {
    const welcome: AppManifest = {
      ...withSignIn,
      screens: { ...withSignIn.screens, welcome: { title: "Welcome", presentation: "stack" } },
      navigation: { tabs: ["home", "profile"], initial: "welcome" },
    }
    expect(index(welcome)).toContain('href={user ? HOME : "/welcome"}')
  })

  it("only redirects when there is no account hook or no sign-in screen", () => {
    expect(compileManifest(withSignIn)["app/index.tsx"]).toContain('href="/sign-in"')
    expect(index(manifest)).toContain('href="/home"')
    expect(homeScreenId(index(manifest))).toBe("home")
  })
})

describe("compileManifest connected", () => {
  it("wraps the root layout in QueryClientProvider, importing from @/lib/api, only when connected", () => {
    const local = compileManifest(manifest)["app/_layout.tsx"]
    expect(local).not.toContain("QueryClientProvider")
    expect(local).not.toContain("@/lib/api")

    const connected = compileManifest(manifest, { queryClientModule: "@/lib/api" })["app/_layout.tsx"]
    expect(connected).toContain('import { QueryClientProvider } from "@tanstack/react-query"')
    expect(connected).toContain('import { queryClient } from "@/lib/api"')
    expect(connected).toContain("<QueryClientProvider client={queryClient}>")
    // Still wraps every modal screen and GestureHandlerRootView the same way.
    expect(connected).toContain('<Stack.Screen name="add-habit" options={{ presentation: "modal" }} />')
    expect(connected.indexOf("<GestureHandlerRootView")).toBeLessThan(connected.indexOf("<QueryClientProvider"))
  })
})

describe("compileManifest determinism", () => {
  it("produces byte-identical output for the same manifest", () => {
    const a = compileManifest(manifest)
    const b = compileManifest(structuredClone(manifest))
    expect(a).toEqual(b)
  })

  it("doesn't depend on key order in the manifest's objects", () => {
    const reordered: AppManifest = {
      ...manifest,
      screens: { "add-habit": manifest.screens["add-habit"], home: manifest.screens.home, profile: manifest.screens.profile, "habit-detail": manifest.screens["habit-detail"] },
    }
    expect(compileManifest(reordered)).toEqual(compileManifest(manifest))
  })
})

describe("compileManifest messages", () => {
  it("mounts the toaster only in an app that has the module", () => {
    const layout = compileManifest(manifest, { files: { "toast/index.tsx": "" } })["app/_layout.tsx"]
    expect(layout).toContain('import { Toaster } from "@/toast"')
    expect(layout).toContain("<Toaster />")
    expect(compileManifest(manifest)["app/_layout.tsx"]).not.toContain("Toaster")
  })
})

describe("compileManifest nested navigation", () => {
  const nested: AppManifest = {
    ...manifest,
    schemaVersion: 2,
    screens: {
      ...manifest.screens,
      "habit-detail": { ...manifest.screens["habit-detail"], within: ["home"] },
      "sign-in": { title: "Sign in", presentation: "stack", group: "auth" },
    },
  }
  const out = compileManifest(nested)

  it("gives a tab with screens pushed within it a stack of its own that opens on the tab", () => {
    const code = out["app/(tabs)/(home)/_layout.tsx"]
    expect(code).toContain('anchor: "home"')
    expect(code).toContain("<Stack ")
    expect(out["app/(tabs)/_layout.tsx"]).toContain('name="(home)"')
    expect(out["app/(tabs)/_layout.tsx"]).toContain('name="profile"')
    expect(out).not.toHaveProperty(["app/(tabs)/(profile)/_layout.tsx"])
  })

  it("puts a screen several tabs open in an array group, so each tab's stack has it", () => {
    const shared: AppManifest = { ...nested, screens: { ...nested.screens, "habit-detail": { ...nested.screens["habit-detail"], within: ["profile", "home"] } } }
    expect(screenFile(shared, "habit-detail")).toBe("app/(tabs)/(home,profile)/habit-detail.tsx")
    expect(screenFile(shared, "profile")).toBe("app/(tabs)/(profile)/profile.tsx")
    const both = compileManifest(shared)
    expect(both["app/(tabs)/(profile)/_layout.tsx"]).toContain('anchor: "profile"')
    expect(both["app/(tabs)/_layout.tsx"]).toContain('name="(profile)"')
  })

  it("gives each group a stack layout", () => {
    expect(out["app/(auth)/_layout.tsx"]).toContain("<Stack ")
    expect(out["app/(auth)/_layout.tsx"]).not.toContain("anchor")
  })

  it("keeps every screen's address /<id>, so typed navigation doesn't change", () => {
    expect(out["lib/nav.ts"]).toContain('"habit-detail": "/habit-detail",')
    expect(out["lib/nav.ts"]).toContain('"sign-in": "/sign-in",')
  })

  it("draws the main destinations as a drawer when asked, with their icons and titles", () => {
    const drawer = compileManifest({ ...nested, navigation: { ...nested.navigation, drawer: true } })
    expect(drawer).not.toHaveProperty(["app/(tabs)/_layout.tsx"])
    const code = drawer["app/(drawer)/_layout.tsx"]
    expect(code).toContain('import { Drawer } from "expo-router/drawer"')
    expect(code).toContain('name="(home)"')
    expect(code).toContain('title: "Profile"')
    expect(code).toContain('<Ionicons name="person-outline"')
    // Android keeps a header title's first measured width, so the app's font waits until it has loaded.
    expect(code).toContain('...font("heading", "600")')
    expect(code).toContain("useFontsReady()")
    expect(drawer["app/(drawer)/(home)/_layout.tsx"]).toContain('anchor: "home"')
  })

  describe("launch links", () => {
    const shared: AppManifest = { ...nested, screens: { ...nested.screens, "habit-detail": { ...nested.screens["habit-detail"], within: ["home", "profile"] } } }
    const redirect = (m: AppManifest) => {
      const code = compileManifest(m)[NATIVE_INTENT_PATH]
      const js = transform(code, { transforms: ["typescript", "imports"] }).code
      const mod: { exports: { redirectSystemPath?: (a: { path: string }) => string } } = { exports: {} }
      new Function("module", "exports", js)(mod, mod.exports)
      return mod.exports.redirectSystemPath!
    }

    it("only exists while a screen sits in several destinations' stacks", () => {
      expect(out).not.toHaveProperty([NATIVE_INTENT_PATH])
      expect(compileManifest(shared)).toHaveProperty([NATIVE_INTENT_PATH])
    })

    it("opens a shared screen in the first destination's copy, from any kind of link, keeping its query", () => {
      const go = redirect(shared)
      expect(go({ path: "habit-tracker://habit-detail?id=h1" })).toBe("habit-tracker://(tabs)/(home)/habit-detail?id=h1")
      expect(go({ path: "exp://192.168.2.2:4001/api/device/p/manifest/--/habit-detail?id=h1" })).toBe("exp://192.168.2.2:4001/api/device/p/manifest/--/(tabs)/(home)/habit-detail?id=h1")
      expect(go({ path: "/habit-detail" })).toBe("/(tabs)/(home)/habit-detail")
      expect(redirect({ ...shared, navigation: { ...shared.navigation, drawer: true } })({ path: "/habit-detail" })).toBe("/(drawer)/(home)/habit-detail")
    })

    it("leaves every other link alone, a path in the query included", () => {
      const go = redirect(shared)
      for (const path of ["/profile", "habit-tracker://sign-in?next=/habit-detail", "/habit-details", "/"]) expect(go({ path })).toBe(path)
    })
  })

  describe("top tabs", () => {
    const topped: AppManifest = {
      ...nested,
      screens: { ...nested.screens, home: { ...nested.screens.home, topLabel: "Today" }, archive: { title: "Archive", presentation: "stack", top: "home" } },
    }
    const top = compileManifest(topped)

    it("puts a main destination and its top tabs in (top), inside its own stack, which opens on them", () => {
      expect(screenFile(topped, "home")).toBe("app/(tabs)/(home)/(top)/home.tsx")
      expect(screenFile(topped, "archive")).toBe("app/(tabs)/(home)/(top)/archive.tsx")
      expect(screenFile(topped, "habit-detail")).toBe("app/(tabs)/(home)/habit-detail.tsx")
      expect(top["app/(tabs)/(home)/_layout.tsx"]).toContain('anchor: "(top)"')
      expect(top["app/(tabs)/_layout.tsx"]).toContain('name="(home)"')
    })

    it("lists the destination's own screen first, under its top label, and the rest under their titles", () => {
      const code = top["app/(tabs)/(home)/(top)/_layout.tsx"]
      expect(code).toContain('import TopTabs from "expo-router/js-top-tabs"')
      expect(code.indexOf('name="home" options={{ title: "Today" }}')).toBeGreaterThan(-1)
      expect(code.indexOf('name="home"')).toBeLessThan(code.indexOf('name="archive" options={{ title: "Archive" }}'))
    })

    it("names the section above the strip, clear of the status bar, unless the drawer's header already does", () => {
      const code = top["app/(tabs)/(home)/(top)/_layout.tsx"]
      expect(code).toContain('<Text variant="largeTitle" numberOfLines={1}>{"Home"}</Text>')
      expect(code).toContain("insets.top")
      const underDrawer = compileManifest({ ...topped, navigation: { ...topped.navigation, drawer: true } })["app/(drawer)/(home)/(top)/_layout.tsx"]
      expect(underDrawer).not.toContain("largeTitle")
      expect(underDrawer).not.toContain("insets.top")
    })

    it("gives a destination a stack of its own for top tabs alone", () => {
      const only = compileManifest({ ...topped, screens: { ...topped.screens, "habit-detail": manifest.screens["habit-detail"] } })
      expect(only["app/(tabs)/(home)/_layout.tsx"]).toContain('anchor: "(top)"')
      expect(only).not.toHaveProperty(["app/(tabs)/(profile)/_layout.tsx"])
    })
  })
})
