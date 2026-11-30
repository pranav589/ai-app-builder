import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import type { AppAuthApi, AppEnv, AppServices } from "./contract"
import { dataApi } from "./postgres-data/data"

/** What a provider's `runtime` receives. */
export type ServicesInput = {
  projectId: string
  env: AppEnv
  /** The project's current data model: writes for a collection it declares land in that collection's real columns. */
  model?: DataModel | null
  /** Maps a stored file's key to the URL it's served from. */
  fileUrl: (key: string) => string
  /** Where the emailed password-reset link lands. */
  resetRedirect: string
}

/**
 * A provider's AppServices: the shared Postgres data plane plus the provider's
 * own end-user auth and file storage. Used by the builder and, copied, by the
 * self-host server.
 */
export const composeServices =
  (parts: { authApi: (env: AppEnv, resetRedirect: string) => AppAuthApi; uploadFile: (env: AppEnv, dataUrl: string, fileUrl: (key: string) => string) => Promise<{ url: string }> }) =>
  (input: ServicesInput): AppServices => ({
    data: dataApi(input.projectId, input.env, input.model),
    auth: parts.authApi(input.env, input.resetRedirect),
    upload: (dataUrl) => parts.uploadFile(input.env, dataUrl, input.fileUrl),
  })
