import type { BackendProvider } from "../types"
import { syncSchema } from "../postgres-data/data"
import { isConnectConfigured } from "./config"
import { assertPublicEnvTargets } from "./env-targets"
import { authorizeUrl, completeConnect, forgetConnection, hasConnection } from "./connect"
import { runBackendSetup } from "./provision"
import { appServices } from "./services"
import { selfHost } from "./self-host"
import { readFile } from "./storage"

// CloudHike as a backend provider: Connect (OAuth) to link the creator's
// workspace, an AI agent on CloudHike's MCP server to provision, and Postgres +
// S3 + CloudHike Auth (from the project's environment) to serve the app.
export const cloudhikeProvider: BackendProvider = {
  id: "cloudhike",
  connect: {
    isConfigured: isConnectConfigured,
    authorizeUrl,
    complete: completeConnect,
    hasConnection,
    forget: forgetConnection,
  },
  provision: runBackendSetup,
  syncSchema,
  checkEnv: assertPublicEnvTargets,
  runtime: appServices,
  readFile,
  selfHost,
}
