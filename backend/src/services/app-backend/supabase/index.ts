import type { BackendProvider } from "../types"
import { isConnectConfigured } from "./config"
import { authorizeUrl, completeConnect, forgetConnection, hasConnection } from "./connect"
import { runBackendSetup } from "./provision"
import { exportFiles } from "./export-files"
import { publicConfig } from "./public-config"
import { schemaHash, syncSchema } from "./sync"
import { selfHost } from "./self-host"
import { syncServerFunctions } from "./server-functions"
import { appServices, readFile } from "./services"

// Supabase as a backend provider: OAuth to link the creator's organization, the
// Management API to create a project, and that project's Postgres, Auth and
// Storage to serve the app.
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
  syncServer: syncServerFunctions,
  publicConfig,
  exportFiles,
  proxy: { runtime: appServices, readFile, selfHost },
}
