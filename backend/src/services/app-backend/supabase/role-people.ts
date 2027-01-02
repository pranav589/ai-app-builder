import type postgres from "postgres"

import { readEnv, type BackendRow } from "../app-backend"
import { AppBackendError } from "../contract"
import { appSql } from "../postgres-data/pool"
import type { RoleHolder } from "../types"

// The creator's side of role-sql.ts: the same table, reached with the database's own credentials instead of a person's,
// so the app's rules about who may give a role don't apply.

const MAX_PEOPLE = 500

async function withRoles<T>(projectId: string, row: BackendRow, run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  try {
    return await run(appSql(projectId, readEnv(row)))
  } catch (e) {
    // 42P01: the roles table isn't there until the app's schema has synced with its roles.
    if ((e as { code?: string }).code === "42P01") throw new AppBackendError("Roles aren't set up in the app's database yet. Reload the workspace so its database updates, then try again.", 409)
    throw e
  }
}

export const rolePeople = (projectId: string, row: BackendRow): Promise<RoleHolder[]> =>
  withRoles(projectId, row, async (sql) => [
    ...(await sql<RoleHolder[]>`
      select r.role, u.id, coalesce(left(btrim(u.raw_user_meta_data ->> 'name'), 60), '') as name, u.email::text as email, r.self
      from public.app_roles r join auth.users u on u.id = r.user_id order by r.given_at limit ${MAX_PEOPLE}`),
  ])

export const giveRole = (projectId: string, row: BackendRow, role: string, email: string): Promise<void> =>
  withRoles(projectId, row, async (sql) => {
    const given = await sql`
      insert into public.app_roles (user_id, role) select u.id, ${role} from auth.users u where lower(u.email) = lower(${email}) limit 1
      on conflict (user_id, role) do update set self = false returning user_id`
    if (!given.length) throw new AppBackendError("Nobody has signed up in the app with that email yet. Ask them to create an account first.", 404)
  })

export const takeRole = (projectId: string, row: BackendRow, role: string, personId: string): Promise<void> =>
  withRoles(projectId, row, async (sql) => {
    await sql`delete from public.app_roles where role = ${role} and user_id::text = ${personId}`
  })
