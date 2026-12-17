import type { BackendConfig } from "@app/shared/app-runtime/app-doc"
import type { BackendProviderId } from "@app/shared/app-backend/providers"
import { restClient } from "../app-project/rest-client"
import type { AppClient } from "./app-client"
import { supabaseClient } from "./supabase/client"

// Which client an app's code is written for. Apart from registry.ts so the parts of the builder that only write or
// check code don't pull in providers' account and database code.

const CLIENTS: Record<BackendProviderId, (tablePrefix: string) => AppClient> = { supabase: supabaseClient }

/** Null until a backend is connected: the app then keeps its data on the device. */
export function appClientFor(backend: BackendConfig): AppClient | null {
  if (backend.provider === "local") return null
  if (!backend.direct) return restClient
  return CLIENTS[backend.provider](backend.tablePrefix ?? "")
}

const EVERY_CLIENT = [restClient, ...Object.values(CLIENTS).map((client) => client(""))]

/** Every module any client provides, which screens never import themselves. */
export const CLIENT_MODULES: readonly string[] = EVERY_CLIENT.flatMap((c) => c.modules)
/** The files of the clients that talk to a provider directly. */
export const DIRECT_CLIENT_PATHS: readonly string[] = EVERY_CLIENT.slice(1).flatMap((c) => c.paths)
/** The client whose files an app holds, whatever its doc says it is connected to. */
export const directClientIn = (files: Record<string, unknown>): AppClient | null => EVERY_CLIENT.slice(1).find((c) => c.paths.some((p) => files[p] !== undefined)) ?? null
export const ALL_CLIENT_DEPENDENCIES: Record<string, string> = Object.assign({}, ...EVERY_CLIENT.map((c) => c.dependencies))
