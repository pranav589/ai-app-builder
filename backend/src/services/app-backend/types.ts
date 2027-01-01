import type { BackendRow } from "./app-backend"
import type { LiveRun } from "@/lib/agent/registry"
import type { BackendProviderId, BackendService } from "@app/shared/app-backend/providers"
import type { AppDoc, BackendLayout } from "@app/shared/app-runtime/app-doc"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import type { FileMap } from "@app/shared/verify/types"
import type { AppEnv, AppServices } from "./contract"

// A backend provider a creator can connect a generated app to. Each lives in
// its own folder next to this file (supabase/ today) and is listed in
// registry.ts; nothing outside its folder knows how it works. A provider links
// the creator's account and sets a backend up, and its AppClient (clients.ts)
// is the code a built app talks to that backend with, directly.

/** A failed account link. `code` "invalid_grant" means the link expired; "invalid_client" means our own credentials are wrong. */
export class ConnectError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

/** Someone with a role in the app. `self`: they took it themselves. */
export type RoleHolder = { role: string; id: string; name: string; email: string; self: boolean }

export interface BackendProvider {
  id: BackendProviderId

  /** Linking the creator's provider account to the builder (an OAuth-style redirect and code exchange). */
  connect: {
    /** Our own client credentials are set on this server. */
    isConfigured(): boolean
    /** Where to send the browser; the provider redirects back to its callback route with `state` and a code. */
    authorizeUrl(state: string): string
    /** Exchanges the code and stores the creator's access. `state` is the nonce `authorizeUrl` was given (for providers that bind it, e.g. PKCE). Throws ConnectError. */
    complete(userId: string, code: string, state: string): Promise<void>
    /** Whether the link still works, not only that one was made: a link that died on the provider's side is false. */
    hasConnection(userId: string): Promise<boolean>
    /** Forgets the stored access here (the creator may also revoke it on the provider's side). */
    forget(userId: string): Promise<void>
  }

  /**
   * Sets up (or repairs) the app's backend: project, services, credentials,
   * tables. Saves the app_backends row (provider, status, envEnc), points the
   * app doc's `backend` at this provider, and streams progress to `run`.
   * Must be safe to run again.
   */
  provision(run: LiveRun, projectId: string, userId: string, services: BackendService[]): Promise<void>

  /** Creates/updates the tables and access rules for the app's data model, seeding empty ones. */
  syncSchema(env: AppEnv, model: DataModel, layout: BackendLayout): Promise<void>

  /** Changes exactly when syncSchema has something new to apply. */
  schemaHash(model: DataModel, layout: BackendLayout): string

  /** The app's server side, for a provider whose BACKEND_PROVIDERS features include serverApis. Only direct apps have one. */
  server?: {
    /** Deploys what the manifest's `server` section and the data model's payment rules declare (and removes what they dropped). */
    sync(projectId: string, row: BackendRow, doc: AppDoc): Promise<void>
    /** Where an app's server function `name` is called from outside the app (a payment provider's webhook). */
    functionUrl(row: BackendRow, name: string): string
    /**
     * The app's keys, in the provider's own secret store: a value goes straight there and is never stored, logged or
     * read back. `userId` is the creator, whose linked account does the calls. Failures are AppBackendErrors fit to show.
     */
    keys: {
      /** Which of `names` are set. */
      setNames(userId: string, row: BackendRow, names: string[]): Promise<string[]>
      /** Sets each key in `values`, by name. */
      set(userId: string, row: BackendRow, values: Record<string, string>): Promise<void>
      clear(userId: string, row: BackendRow, names: string[]): Promise<void>
    }
  }

  /** Push sending, for a provider whose BACKEND_PROVIDERS features include push: the app's own backend sends on its "notify" rules. */
  push?: {
    /** The push tokens of the app account with `email` on phones running the build of `easProjectId`. An AppBackendError (409) says what to do while push isn't set up. */
    tokensFor(projectId: string, row: BackendRow, easProjectId: string, email: string): Promise<string[]>
  }

  /**
   * Who has which role, for a provider whose BACKEND_PROVIDERS features include roles: the creator gives and takes them
   * here, whatever the app's own rules about giving say. Failures the creator can act on are AppBackendErrors.
   */
  roles?: {
    /** Everyone with a role, whoever has had it longest first. */
    people(projectId: string, row: BackendRow): Promise<RoleHolder[]>
    /** Gives `role` to the app account with `email`. */
    give(projectId: string, row: BackendRow, role: string, email: string): Promise<void>
    take(projectId: string, row: BackendRow, role: string, personId: string): Promise<void>
  }

  /** What a built app is configured with, for this provider's AppClient: only values that are public by design. */
  publicConfig(env: AppEnv): Record<string, string>

  /** What a ZIP/GitHub export of a direct app adds so the backend can be recreated: schema files and a README section. */
  exportFiles(model: DataModel, layout: BackendLayout): { files: FileMap; readme: string }

  /** Only for apps connected before they talked to their provider directly, whose calls go through this server. */
  proxy?: {
    /** The app's data, auth and uploads on this provider. */
    runtime(input: {
      projectId: string
      env: AppEnv
      model?: DataModel | null
      fileUrl: (key: string) => string
      resetRedirect: string
    }): AppServices

    /** A stored upload, for serving from our origin. Throws a 404 AppBackendError when it doesn't exist. */
    readFile(env: AppEnv, key: string): Promise<{ body: Uint8Array; type: string }>

    /** What a ZIP/GitHub export adds so the creator can run the backend themselves: files under server/ and a README section. */
    selfHost(): { files: FileMap; readme: string }
  }
}
