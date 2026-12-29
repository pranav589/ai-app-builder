import type { BackendRow } from "../app-backend"
import { AppBackendError } from "../contract"
import type { BackendProvider } from "../types"
import { getAccessToken, markRevoked } from "./connect"
import { deleteSecrets, listSecretNames, setSecrets, SupabaseApiError, SupabaseRevokedError } from "./management"

// The app's keys on Supabase: its project's Edge Function secrets, set with the creator's linked account. A value is
// passed straight on and never kept or logged here.

async function tokenFor(userId: string) {
  const token = await getAccessToken(userId)
  if (!token) throw new AppBackendError("Connect your Supabase account again from Integrations, then set the key.", 409)
  return token
}

function projectRef(row: BackendRow) {
  if (!row.externalProjectId) throw new AppBackendError("This app's Supabase project isn't ready yet.", 409)
  return row.externalProjectId
}

async function onSupabase<T>(userId: string, row: BackendRow, call: (token: string, ref: string) => Promise<T>): Promise<T> {
  try {
    return await call(await tokenFor(userId), projectRef(row))
  } catch (e) {
    if (e instanceof SupabaseRevokedError) {
      await markRevoked(userId)
      throw new AppBackendError("Supabase no longer accepts this connection. Connect your account again from Integrations.", 409)
    }
    // A connection made before Tendril asked for secret access can read the names but not set a key.
    if (e instanceof SupabaseApiError && e.status === 403 && /scope/i.test(e.message)) {
      throw new AppBackendError("Your Supabase connection doesn't allow setting keys yet. Connect your Supabase account again from Integrations, then set the key.", 409)
    }
    if (e instanceof SupabaseApiError) throw new AppBackendError(e.message, 502)
    throw e
  }
}

export const supabaseKeys: NonNullable<BackendProvider["server"]>["keys"] = {
  async setNames(userId, row, names) {
    const set = new Set(await onSupabase(userId, row, listSecretNames))
    return names.filter((n) => set.has(n))
  },
  async set(userId, row, values) {
    await onSupabase(userId, row, (token, ref) => setSecrets(token, ref, Object.entries(values).map(([name, value]) => ({ name, value }))))
  },
  async clear(userId, row, names) {
    await onSupabase(userId, row, (token, ref) => deleteSecrets(token, ref, names))
  },
}
