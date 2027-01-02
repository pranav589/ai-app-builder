import type { PeopleView } from "@app/shared/api-types"
import { providerInfo } from "@app/shared/app-backend/providers"
import { describeJoining } from "@app/shared/app-runtime/roles"
import { getBackend } from "./app-backend"
import { currentDoc } from "./backend.service"
import { AppBackendError } from "./contract"
import { providerFor } from "./registry"

// Who has which of the app's roles (the data model's "roles"), for its creator: the People panel. The people are the
// app's own accounts and the roles are kept in its backend; Tendril stores neither.

/** The app's roles, and where they are kept: a ready backend it talks to directly, whose provider keeps them. */
async function appRoles(projectId: string) {
  const [doc, row] = await Promise.all([currentDoc(projectId), getBackend(projectId)])
  const keeper = row && doc.backend.direct && row.status === "ready" ? providerFor(row).roles : undefined
  return { roles: doc.data?.roles ?? {}, store: row && keeper ? { row, keeper } : null }
}

export async function getPeople(projectId: string): Promise<PeopleView> {
  const { roles, store } = await appRoles(projectId)
  const names = Object.keys(roles)
  const people = store && names.length ? await store.keeper.people(projectId, store.row) : []
  return {
    backend: store ? "ready" : "none",
    provider: store ? providerInfo(store.row.provider).label : null,
    roles: names.map((name) => ({
      name,
      label: roles[name].label,
      joining: describeJoining(roles[name], roles),
      people: people.flatMap(({ role, ...person }) => (role === name ? [person] : [])),
    })),
  }
}

async function storeFor(projectId: string, role: string) {
  const { roles, store } = await appRoles(projectId)
  if (!Object.hasOwn(roles, role)) throw new AppBackendError("This app doesn't have that role.", 404)
  if (!store) throw new AppBackendError("Connect a backend to this app first: its people and their roles are kept there.", 409)
  return store
}

export async function givePersonRole(projectId: string, role: string, email: string): Promise<PeopleView> {
  const address = email.trim()
  if (!address.includes("@") || address.length > 320) throw new AppBackendError("Enter the email they signed up with.")
  const { row, keeper } = await storeFor(projectId, role)
  await keeper.give(projectId, row, role, address)
  return getPeople(projectId)
}

export async function takePersonRole(projectId: string, role: string, personId: string): Promise<PeopleView> {
  const { row, keeper } = await storeFor(projectId, role)
  await keeper.take(projectId, row, role, personId)
  return getPeople(projectId)
}
