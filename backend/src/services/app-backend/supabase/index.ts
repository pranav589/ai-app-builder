import type { BackendProvider } from "../types"
import { isConnectConfigured } from "./config"
import { authorizeUrl, completeConnect, forgetConnection, hasConnection } from "./connect"
import { runBackendSetup } from "./provision"
import { exportFiles } from "./export-files"
import { publicConfig } from "./public-config"
import { schemaHash, syncSchema } from "./sync"
import { selfHost } from "./self-host"
import { pushTokensFor } from "./push-tokens"
import { giveRole, rolePeople, takeRole } from "./role-people"
import { functionUrl, syncServerFunctions } from "./server-functions"
import { supabaseKeys } from "./server-keys"
import { appServices, readFile } from "./services"

// Supabase as a backend provider: OAuth to link the creator's organization, the
// Management API to create a project, and that project's Postgres, Auth and
// Storage to serve the app. Its server side is Edge Functions and their secrets;
// pushes go out from database triggers (push-sql.ts).
export const supabaseProvider: BackendProvider = {
  id: "supabase",
  connect: {
    isConfigured: isConnectConfigured,
    authorizeUrl,
    complete: completeConnect,
    hasConnection,
    forget: forgetConnection,
  },
  provision: runBackendSetup,
  syncSchema,
  schemaHash,
  server: { sync: syncServerFunctions, keys: supabaseKeys, functionUrl },
  push: { tokensFor: pushTokensFor },
  roles: { people: rolePeople, give: giveRole, take: takeRole },
  publicConfig,
  exportFiles,
  proxy: { runtime: appServices, readFile, selfHost },
}
