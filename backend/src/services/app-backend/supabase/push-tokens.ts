import { readEnv, type BackendRow } from "../app-backend"
import { AppBackendError } from "../contract"
import { appSql } from "../postgres-data/pool"

/** The push tokens push-sql.ts stores for the app account with `email`, on phones running the build of `easProjectId`. */
export async function pushTokensFor(projectId: string, row: BackendRow, easProjectId: string, email: string): Promise<string[]> {
  try {
    const rows = await appSql(projectId, readEnv(row))<{ token: string }[]>`
      select t.token from public.app_push_tokens t join auth.users u on u.id = t.user_id
      where t.expo_project = ${easProjectId} and lower(u.email) = lower(${email})`
    return rows.map((r) => r.token)
  } catch (e) {
    // 42P01: the push tables aren't there until the app's schema has synced with its rules.
    if ((e as { code?: string }).code === "42P01") throw new AppBackendError("Push isn't set up in the app's database yet. Open the app in the workspace so its database updates, then try again.", 409)
    throw e
  }
}
