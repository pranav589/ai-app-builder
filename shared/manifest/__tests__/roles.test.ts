import { transformSync } from "esbuild"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NO_BACKEND_FEATURES } from "@app/shared/app-backend/providers"
import { compileManifest, dataFromManifest } from "@app/shared/manifest/compile"
import { canViewAs, rolesDoc, ROLES_PATH } from "@app/shared/manifest/roles"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"
import { EVERY_ROLE_FLAG } from "@app/shared/preview/protocol"
import { typeErrors } from "./type-check"

const ROLES: NonNullable<AppManifest["roles"]> = { manager: { label: "Manager", join: "given" }, cook: { label: "Cook", join: "given", grantedBy: ["manager"] }, driver: { label: "Driver", join: "self" } }
const app = (over: Partial<AppManifest> = {}): AppManifest => ({
  schemaVersion: 2,
  app: { name: "Canteen", slug: "canteen" },
  screens: {
    "sign-in": { title: "Sign in", presentation: "stack" },
    menu: { title: "Menu", presentation: "tab", icon: "restaurant-outline" },
    kitchen: { title: "Kitchen", presentation: "tab", icon: "flame-outline", roles: ["cook"] },
  },
  navigation: { tabs: ["menu", "kitchen"], initial: "sign-in" },
  collections: { orders: { label: "Orders", fields: { dish: { type: "string" } }, seed: [], access: { read: { role: "cook", owner: true }, create: "signedIn", update: { role: "cook" }, delete: "none" } } },
  roles: ROLES,
  allowedPackages: [],
  ...over,
})
const AUTH = { "hooks/useAuth.ts": "" }
const connected = { queryClientModule: "@/lib/client", features: { ...NO_BACKEND_FEATURES, roles: true }, files: AUTH }
const local = { files: { ...AUTH, "stores/useAuthStore.ts": "" } }
const TABS = "app/(tabs)/_layout.tsx"

describe("compiling roles", () => {
  it("writes lib/roles.ts and its gate only for an app with roles and people who sign in", () => {
    expect(compileManifest(app(), connected)["app/_layout.tsx"]).toContain("<RoleGate />")
    for (const out of [compileManifest(app({ roles: undefined }), connected), compileManifest(app(), { ...connected, files: {} })]) {
      expect(out[ROLES_PATH]).toBeUndefined()
      expect(out["app/_layout.tsx"]).not.toContain("RoleGate")
    }
  })

  it("leaves an app without roles exactly as it was", () => {
    const plain = app({ roles: undefined })
    delete plain.screens.kitchen.roles
    const out = compileManifest(plain, connected)
    expect(Object.values(out).join("\n")).not.toMatch(/useShownScreens|lib\/roles|RoleGate/)
  })

  it("lets the preview switch roles only without a backend", () => {
    expect(canViewAs(compileManifest(app(), local))).toBe(true)
    expect(canViewAs(compileManifest(app(), connected))).toBe(false)
  })

  it("hides the tab in each kind of main navigation", () => {
    expect(compileManifest(app(), local)[TABS]).toContain('hidden={!shows("kitchen")}')
    expect(compileManifest(app(), local)[TABS]).not.toContain('shows("menu")')
    expect(compileManifest(app(), { files: { ...local.files, "components/AppTabBar.tsx": "export default function AppTabBar() {}" } })[TABS]).toContain("!shows(tab.id)")
    const drawer = compileManifest(app({ navigation: { tabs: ["menu", "kitchen"], initial: "sign-in", drawer: true } }), local)
    expect(Object.entries(drawer).find(([path]) => /drawer.*_layout/.test(path))?.[1]).toContain('drawerItemStyle: shows("kitchen") ? undefined : { display: "none" }')
  })

  it("keeps the roles in the data model", () => {
    expect(dataFromManifest(undefined, app()).roles).toEqual(ROLES)
    expect(dataFromManifest(undefined, app({ roles: undefined })).roles).toBeUndefined()
  })
})

describe("checking roles in the manifest", () => {
  const codes = (over: Partial<AppManifest>) => validateManifest(app(over)).diagnostics.map((d) => d.code)
  const { kitchen, ...others } = app().screens

  it("accepts a working set", () => expect(validateManifest(app()).diagnostics).toEqual([]))
  it("names a role that doesn't exist, in a rule and on a screen", () => {
    const { cook: _cook, ...rest } = ROLES
    expect(codes({ roles: rest })).toEqual(["unknown_role", "unknown_role"])
  })
  it("leaves somewhere for people without a role", () => {
    expect(codes({ screens: { ...others, menu: { ...others.menu, roles: ["driver"] }, kitchen } })).toContain("role_screen")
  })
  it("refuses a role that anyone could hand themselves", () => {
    expect(codes({ roles: { ...ROLES, cook: { label: "Cook", join: "given", grantedBy: ["driver"] } } })).toContain("role")
  })
})

describe("lib/roles.ts types", () => {
  const stubs = `
type Stored<T> = { (): T; <U>(pick: (s: T) => U): U; getState(): T; setState(next: Partial<T> | ((s: T) => Partial<T>)): unknown }
declare module "react-native" { export const AppState: { addEventListener(type: "change", fn: (state: string) => void): { remove(): void } } }
declare module "expo-router" { export const router: { replace(href: string): void }; export function usePathname(): string }
declare module "@/hooks/useAuth" { export function useAuth(): { user: { id: string; name: string; email: string } | null; isLoading: boolean } }
declare module "@/stores/useAuthStore" { export const useAuthStore: Stored<{ user: { id: string } | null; setUser(u: { id: string; name: string; email: string }): void }> }
declare module "@react-native-async-storage/async-storage" { const s: object; export default s }
declare module "zustand" { export function create<T>(): (init: () => T) => Stored<T> }
declare module "zustand/middleware" { export function persist<T>(init: () => T, o: { name: string; storage: unknown; partialize: (s: T) => Partial<T>; onRehydrateStorage: () => () => void }): () => T; export function createJSONStorage(get: () => object): unknown }
declare module "@tanstack/react-query" { export function useQuery<T>(q: { queryKey: unknown[]; queryFn: () => Promise<T>; enabled: boolean }): { data: T | undefined; isError: boolean; isLoading: boolean; error: Error | null } }
declare module "@/lib/client" { export const queryClient: { invalidateQueries(q: { queryKey: string[] }): Promise<void> } }
declare module "@/lib/backend-calls" { export function callProcedure(name: string, args: Record<string, unknown>): Promise<unknown> }`
  const source = (opts: object, roles = ROLES) => compileManifest(app({ roles }), opts)[ROLES_PATH]
  const usage = `import { useRoles, useRolePeople, useShownScreens, ROLES } from "./lib/roles"
const { has, join, leave } = useRoles()
if (has("cook", "manager")) void join("driver").then(() => leave("cook"))
const { people, give, take, mayGive } = useRolePeople("cook")
if (mayGive) void give("a@b.c").then(() => take(people[0].id))
useShownScreens().shows("kitchen"); ROLES.cook
`
  it.each([["connected", connected], ["without a backend", local], ["without a backend or an auth store", { files: AUTH }]])("checks %s", (_, opts) => {
    expect(typeErrors({ name: "roles", source: source(opts) }, usage, stubs)).toEqual([])
    const { cook: _cook, ...noGivers } = ROLES
    expect(typeErrors({ name: "roles", source: source(opts, { ...noGivers, cook: { label: "Cook", join: "given" } }) }, `import { useRoles } from "./lib/roles"\nuseRoles().has("cook")\n`, stubs)).toEqual([])
  }, 30_000)

  it("refuses taking a given role, and one that doesn't exist", () => {
    const wrong = (line: string) => typeErrors({ name: "roles", source: source(connected) }, `import { useRoles, useRolePeople } from "./lib/roles"\n${line}\n`, stubs).length
    expect(wrong(`useRoles().join("cook")`)).toBeGreaterThan(0)
    expect(wrong(`useRoles().has("chef")`)).toBeGreaterThan(0)
    expect(wrong(`useRolePeople("driver")`)).toBeGreaterThan(0)
  }, 30_000)
})

describe("lib/roles.ts without a backend", () => {
  type Roles = {
    useRoles: () => { roles: string[]; has: (...r: string[]) => boolean; join: (r: string) => Promise<void>; leave: (r: string) => Promise<void> }
    useRolePeople: (r: string) => { people: { email: string }[]; mayGive: boolean; give: (e: string) => Promise<void> }
    useShownScreens: () => { shows: (id: string) => boolean }
    useRoleGate: () => void
    viewAs: (role: string | null) => void
  }
  const replace = vi.fn()
  let user: object | null
  let path: string

  function load(): Roles {
    const store = <T extends object>(init: () => T) => {
      let state = init()
      const use = (pick?: (s: T) => unknown) => (pick ? pick(state) : state)
      return Object.assign(use, { getState: () => state, setState: (next: Partial<T> | ((s: T) => Partial<T>)) => void (state = { ...state, ...(typeof next === "function" ? next(state) : next) }) })
    }
    const modules: Record<string, unknown> = {
      react: { useEffect: (run: () => void) => run() },
      "expo-router": { router: { replace }, usePathname: () => path },
      "@/hooks/useAuth": { useAuth: () => ({ user, isLoading: false }) },
      "@/stores/useAuthStore": { useAuthStore: { getState: () => ({ user, setUser: (u: object) => void (user = u) }) } },
      "@react-native-async-storage/async-storage": {},
      zustand: { create: () => store },
      "zustand/middleware": { createJSONStorage: () => ({}), persist: (init: () => object, o: { onRehydrateStorage: () => () => void }) => (queueMicrotask(() => o.onRehydrateStorage()()), init) },
    }
    const module = { exports: {} as Roles }
    new Function("require", "module", "exports", transformSync(compileManifest(app(), local)[ROLES_PATH], { loader: "ts", format: "cjs" }).code)((s: string) => modules[s], module, module.exports)
    return module.exports
  }

  beforeEach(() => {
    user = { id: "u" }
    path = "/menu"
    replace.mockClear()
  })
  afterEach(() => void delete (globalThis as Record<string, unknown>)[EVERY_ROLE_FLAG])

  it("shows a role's screen to people with it, and sends anyone else back to the start", async () => {
    const r = load()
    await Promise.resolve()
    expect(r.useShownScreens().shows("kitchen")).toBe(false)
    expect(r.useShownScreens().shows("menu")).toBe(true)
    path = "/kitchen"
    r.useRoleGate()
    expect(replace).toHaveBeenCalledWith("/")
    replace.mockClear()
    r.viewAs("cook")
    r.useRoleGate()
    expect(replace).not.toHaveBeenCalled()
    expect(r.useShownScreens().shows("kitchen")).toBe(true)
    expect(r.useRoles().has("cook", "manager")).toBe(true)
  })

  it("signs a sample person in to view the app as a role, and back to none", async () => {
    user = null
    const r = load()
    await Promise.resolve()
    r.viewAs("manager")
    expect(user).toMatchObject({ name: "Sam" })
    expect(r.useRolePeople("cook").mayGive).toBe(true)
    await r.useRolePeople("cook").give("Ravi@example.com")
    expect(r.useRolePeople("cook").people).toMatchObject([{ email: "ravi@example.com" }])
    r.viewAs(null)
    expect(r.useRoles().roles).toEqual([])
  })

  it("keeps a role someone chose", async () => {
    const r = load()
    await Promise.resolve()
    await r.useRoles().join("driver")
    expect(r.useRoles().roles).toEqual(["driver"])
    await r.useRoles().leave("driver")
    expect(r.useRoles().roles).toEqual([])
  })

  it("opens every screen where the canvas and the checks look at them all", () => {
    ;(globalThis as Record<string, unknown>)[EVERY_ROLE_FLAG] = true
    user = null
    path = "/kitchen"
    const r = load()
    r.useRoleGate()
    expect(replace).not.toHaveBeenCalled()
    expect(r.useShownScreens().shows("kitchen")).toBe(true)
  })
})

describe("what the coder is told", () => {
  it("covers this app's roles, and nothing for an app without any", () => {
    expect(rolesDoc(app({ roles: undefined }))).toBe("")
    const doc = rolesDoc(app())
    expect(doc).toContain('"kitchen" (cook)')
    expect(doc).toContain('await join("driver")')
    expect(doc).toContain('useRolePeople("cook")')
  })
})
