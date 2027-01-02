import { BACKEND_CALLS_MODULE, type BackendFeatures } from "@app/shared/app-backend/providers"
import { describeAccess } from "@app/shared/app-runtime/access"
import { rolesNamed } from "@app/shared/app-runtime/roles"
import type { AppRole } from "@app/shared/app-runtime/data-model-types"
import { EVERY_ROLE_FLAG } from "@app/shared/preview/protocol"
import type { FileMap } from "@app/shared/verify/types"
import type { AppManifest } from "./schema"

// lib/roles.ts (compiler-owned): which roles the signed-in person has, how they get one, and which screens are for whom,
// from the manifest's "roles". It only decides what is shown: the access rules in the database are what protects the
// data. Without a backend nobody can be given a role, so the workspace's preview switches between them (viewAs).

export const ROLES_PATH = "lib/roles.ts"
export const ROLES_MODULE = "@/lib/roles"
const VIEW_AS = "viewAs"
/** Whether the preview can switch the person's role: only without a backend, where nobody can be given one. */
export const canViewAs = (files: FileMap) => !!files[ROLES_PATH]?.includes(`export function ${VIEW_AS}(`)

type Options = { queryClientModule?: string; features?: BackendFeatures; files: FileMap }

const names = (list: string[]) => list.map((n) => JSON.stringify(n)).join(" | ") || "never"
const inApp = (roles: Record<string, AppRole>) => Object.entries(roles).filter(([, r]) => r.grantedBy?.length)

/** The screens only some people see, by id. */
export const roleScreens = (m: AppManifest): Record<string, string[]> =>
  Object.fromEntries(Object.entries(m.screens).flatMap(([id, s]) => (s.roles?.length ? [[id, s.roles]] : [])).sort(([a], [b]) => (a < b ? -1 : 1)))

const CONNECTED = `/** What the database says this person is. Undefined while that isn't known. */
function useHeld(): { held: Role[] | undefined; failed: boolean } {
  const { user } = useAuth()
  const { data, isError } = useQuery({ queryKey: ["roles", user?.id], queryFn: async () => (await callProcedure("app_role_mine", {})) as Role[], enabled: !!user })
  return { held: data, failed: isError }
}
// Waits for the new answer, so a screen opened right after is the right one.
const changed = () => queryClient.invalidateQueries({ queryKey: ["roles"] })

async function join(role: OpenRole): Promise<void> {
  await callProcedure("app_role_join", { role_name: role })
  await changed()
}
async function leave(role: Role): Promise<void> {
  await callProcedure("app_role_leave", { role_name: role })
  await changed()
}
`

const CONNECTED_PEOPLE = `
export function useRolePeople(role: GivenRole): RolePeople {
  const { user } = useAuth()
  const { roles } = useRoles()
  const mayGive = GIVEN_BY[role].some((giver) => roles.includes(giver))
  const key = ["role-people", role, user?.id]
  const { data, isLoading, error } = useQuery({ queryKey: key, queryFn: async () => (await callProcedure("app_role_people", { role_name: role })) as RolePerson[], enabled: !!user && mayGive })
  const again = () => queryClient.invalidateQueries({ queryKey: ["role-people", role] })
  return {
    people: data ?? [],
    mayGive,
    isLoading,
    error,
    give: async (email) => {
      await callProcedure("app_role_give", { role_name: role, person_email: email })
      await again()
    },
    take: async (id) => {
      await callProcedure("app_role_take", { role_name: role, person: id })
      await again()
    },
  }
}
`

const local = (slug: string, switchable: boolean) => `type Held = { held: Role[]; people: { role: string; person: RolePerson }[]; ready: boolean }
type RolePerson = { id: string; name: string; email: string }

// No backend, so nobody gives roles yet: this phone keeps the ones its one person took, or that the preview switched to.
const useStore = create<Held>()(
  persist((): Held => ({ held: [], people: [], ready: false }), {
    name: ${JSON.stringify(`${slug}:roles`)},
    storage: createJSONStorage(() => AsyncStorage),
    partialize: ({ held, people }) => ({ held, people }),
    onRehydrateStorage: () => () => useStore.setState({ ready: true }),
  })
)

function useHeld(): { held: Role[] | undefined; failed: boolean } {
  const { held, ready } = useStore()
  // A role an edit has since removed is no role.
  return { held: ready ? held.filter((r) => r in ROLES) : undefined, failed: false }
}
async function join(role: OpenRole): Promise<void> {
  useStore.setState(({ held }) => ({ held: [...held.filter((r) => r !== role), role] }))
}
async function leave(role: Role): Promise<void> {
  useStore.setState(({ held }) => ({ held: held.filter((r) => r !== role) }))
}
${switchable ? `
/** The workspace's preview shows the app as someone with this role, or with none. */
export function ${VIEW_AS}(role: string | null): void {
  useStore.setState({ held: role !== null && role in ROLES ? [role as Role] : [] })
  if (!useAuthStore.getState().user) useAuthStore.getState().setUser({ id: "local-user", name: "Sam", email: "sam@example.com" })
}
` : ""}`

const LOCAL_PEOPLE = `
export function useRolePeople(role: GivenRole): RolePeople {
  const { roles } = useRoles()
  const people = useStore((s) => s.people)
  return {
    people: people.flatMap((p) => (p.role === role ? [p.person] : [])),
    mayGive: GIVEN_BY[role].some((giver) => roles.includes(giver)),
    isLoading: false,
    error: null,
    give: async (email) => {
      const id = email.trim().toLowerCase()
      if (!id.includes("@")) throw new Error("Nobody has signed up with that email yet.")
      useStore.setState((s) => ({ people: [...s.people.filter((p) => p.role !== role || p.person.id !== id), { role, person: { id, name: id.split("@")[0], email: id } }] }))
    },
    take: async (id) => {
      useStore.setState((s) => ({ people: s.people.filter((p) => p.role !== role || p.person.id !== id) }))
    },
  }
}
`

/** lib/roles.ts and the root layout's part that keeps people out of screens that aren't theirs; undefined for an app without roles. */
export function rolesSource(m: AppManifest, { queryClientModule, features, files }: Options): { file: string; part: { imports: string; components: string; elements: string } } | undefined {
  const roles = m.roles ?? {}
  const all = Object.keys(roles)
  if (!all.length || files["hooks/useAuth.ts"] === undefined) return undefined
  const connected = features?.roles ? queryClientModule : undefined
  const switchable = !queryClientModule && files["stores/useAuthStore.ts"] !== undefined
  const given = inApp(roles)
  const file = `import { useEffect } from "react"
import { AppState } from "react-native"
import { router, usePathname } from "expo-router"
import { useAuth } from "@/hooks/useAuth"
${
  connected
    ? `import { useQuery } from "@tanstack/react-query"
import { callProcedure } from "${BACKEND_CALLS_MODULE}"
import { queryClient } from "${connected}"
`
    : `import AsyncStorage from "@react-native-async-storage/async-storage"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"
${switchable ? `import { useAuthStore } from "@/stores/useAuthStore"\n` : ""}`
}
/** What someone with each role is called. */
export const ROLES = ${JSON.stringify(Object.fromEntries(Object.entries(roles).map(([name, r]) => [name, r.label])), null, 2)} as const
export type Role = keyof typeof ROLES
/** Roles anyone may take. */
export type OpenRole = ${names(all.filter((n) => roles[n].join === "self"))}

/** The screens only people with one of these roles see. */
const SCREENS: Record<string, readonly Role[]> = ${JSON.stringify(roleScreens(m))}
// The canvas and the build's checks look at every screen, whoever it is for.
const EVERY_ROLE = (globalThis as { ${EVERY_ROLE_FLAG}?: boolean }).${EVERY_ROLE_FLAG} === true

${connected ? CONNECTED : local(m.app.slug, switchable)}
function useMine(): { roles: Role[]; known: boolean; isLoading: boolean } {
  const { user, isLoading } = useAuth()
  const { held, failed } = useHeld()
  if (EVERY_ROLE) return { roles: Object.keys(ROLES) as Role[], known: true, isLoading: false }
  if (!user) return { roles: [], known: false, isLoading }
  return { roles: held ?? [], known: !!held, isLoading: isLoading || (!held && !failed) }
}

/** The signed-in person's roles. has("a", "b") is true with any of them. */
export function useRoles(): { roles: Role[]; has: (...any: Role[]) => boolean; isLoading: boolean; join: (role: OpenRole) => Promise<void>; leave: (role: Role) => Promise<void> } {
  const { roles, isLoading } = useMine()
  return { roles, has: (...any) => any.some((r) => roles.includes(r)), isLoading, join, leave }
}
${
  given.length
    ? `
/** Roles given in the app, by people with one of these. */
const GIVEN_BY = ${JSON.stringify(Object.fromEntries(given.map(([name, r]) => [name, r.grantedBy])))} as const satisfies Partial<Record<Role, readonly Role[]>>
export type GivenRole = keyof typeof GIVEN_BY
${connected ? "export type RolePerson = { id: string; name: string; email: string }" : "export type { RolePerson }"}
type RolePeople = { people: RolePerson[]; mayGive: boolean; isLoading: boolean; error: Error | null; give: (email: string) => Promise<void>; take: (id: string) => Promise<void> }

/** Everyone with the role, for the people who may give it. */${connected ? CONNECTED_PEOPLE : LOCAL_PEOPLE}`
    : ""
}
/** Which screens the person sees, for the app's own navigation. */
export function useShownScreens(): { shows: (screen: string) => boolean; isLoading: boolean } {
  const { roles, isLoading } = useMine()
  return { shows: (screen) => !(screen in SCREENS) || SCREENS[screen].some((r) => roles.includes(r)), isLoading }
}

/** In the root layout: someone who opens a screen that isn't for them (a link, a role taken away) is sent to their first one. */
export function useRoleGate(): void {
  const { roles, known } = useMine()
  const screen = usePathname().split("/").pop() ?? ""
  const refused = known && screen in SCREENS && !SCREENS[screen].some((r) => roles.includes(r))
  useEffect(() => {
    if (refused) router.replace("/")
  }, [refused])
${
  connected
    ? `  // A role given while the app was in the background shows when it is opened again.
  useEffect(() => {
    const states = AppState.addEventListener("change", (state) => {
      if (state === "active") void changed()
    })
    return () => states.remove()
  }, [])
`
    : ""
}}
`
  return {
    file: connected ? file : file.replace('import { AppState } from "react-native"\n', ""),
    part: {
      imports: `import { useRoleGate } from "${ROLES_MODULE}"\n`,
      components: `// Keeps people out of the screens that aren't for their role.\nfunction RoleGate() {\n  useRoleGate()\n  return null\n}\n`,
      elements: `\n        <RoleGate />`,
    },
  }
}

/** What the coder is told about the app's roles; empty for an app without any. */
export function rolesDoc(m: AppManifest): string {
  const roles = m.roles ?? {}
  const all = Object.entries(roles)
  if (!all.length) return ""
  const collections = Object.entries(m.collections).map(([name, c]) => ({ name, label: c.label, access: c.access, notify: c.notify, schedule: c.schedule, fields: Object.entries(c.fields).map(([f, d]) => ({ name: f, ...d })) }))
  const ruled = collections.filter((c) => rolesNamed(c).length)
  const open = all.filter(([, r]) => r.join === "self").map(([name]) => name)
  const given = inApp(roles)
  const screens = Object.entries(roleScreens(m))
  return `ROLES (the manifest's "roles"; "@/lib/roles" is generated from them: who this person is in the app)
import { useRoles${given.length ? ", useRolePeople" : ""} } from "@/lib/roles"
- const { has, roles, isLoading${open.length ? ", join, leave" : ""} } = useRoles(). has("${all[0][0]}") is whether the signed-in person is one. Nobody has a role until they get it, so someone without one is the ordinary user of the app, not an error.
- The database refuses what a role isn't allowed, so a button for it shows only to people who have it: {has("${all[0][0]}") && <Button ... />}. Never keep a role in a collection, a setting, the store or the person's profile, never ask for a code or password to become one, and never add a switch between roles.
${screens.length ? `- These screens, and their tabs, show only to people with the role: ${screens.map(([id, r]) => `"${id}" (${r.join(", ")})`).join("; ")}. The navigation does that by itself; a link or button to one from another screen needs has() around it.\n` : ""}${open.length ? `- Anyone may choose ${open.map((r) => `"${r}"`).join(" or ")}: where people sign up (or on their profile), offer it in plain words, and after signUp() resolves, await join("${open[0]}") before leaving the screen, in the same try/catch.\n` : ""}${given.length ? `- ${given.map(([name, r]) => `"${name}" is given in the app by ${r.grantedBy!.map((g) => `"${g}"`).join(" or ")}`).join("; ")}: const { people, mayGive, give, take, isLoading, error } = useRolePeople("${given[0][0]}"). people are { id, name, email }; give(email) adds someone who has an account and rejects with the reason to show; take(id) asks first with Alert.alert.\n` : ""}- ${all.filter(([, r]) => r.join === "given").length ? "A role that is given comes from the app's creator or the people above: the app never offers it to anyone else, and someone who expects one sees the ordinary app until then." : "Every role here is the person's own choice."}
${all.map(([name, r]) => `- role "${name}": ${r.label}`).join("\n")}
${ruled.length ? `Who may do what with the records:\n${describeAccess(ruled)}\n` : ""}`
}
