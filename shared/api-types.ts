// Shared API contracts and entity types for the web frontend, mobile client, and backend service.

import type { StoredMessage } from "@app/shared/agent/types"
import type { DeviceInfo } from "@app/shared/preview/device-info"
import type { BackendProviderId, BackendProviderStatus } from "@app/shared/app-backend/providers"

export interface User {
  id: string
  name: string | null
  email: string
  credits: number
  createdAt: Date | string
  updatedAt: Date | string
}

export interface ProjectAsset {
  id: string
  name: string
  type: string
  size: number
  key: string
  url?: string | null
}

export interface Project {
  id: string
  userId: string | null
  name: string
  tagline: string | null
  description: string | null
  category: string | null
  platform: string | null
  screensCount: number | null
  status: string | null
  themeColor: string | null
  gradient: string | null
  previewScreens: unknown
  createdAt: Date | string
  updatedAt: Date | string
  prompt: string | null
  assets: ProjectAsset[] | null
  engine: string
  currentVersion: number
  isPublic: boolean
  publicSlug: string | null
}

export type AgentRunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled"

export interface AgentRunRow {
  id: string
  projectId: string
  kind: string
  input: unknown
  status: AgentRunStatus
  jobId: string | null
  attempts: number
  error: string | null
  createdAt: Date | string
  startedAt: Date | string | null
  heartbeatAt: Date | string | null
  finishedAt: Date | string | null
}

export interface AppSnapshotRow {
  id: string
  projectId: string
  version: number
  prompt: string | null
  patch: unknown
  files: Record<string, string>
  status: string
  error: string | null
  createdAt: Date | string
}

export type BackendStatus = "provisioning" | "ready" | "error"

export interface AppBackendRow {
  id: string
  projectId: string
  status: BackendStatus
  connectionId: string | null
  error: string | null
  createdAt: Date | string
  updatedAt: Date | string
}

export interface GithubConnectionRow {
  id: string
  userId: string
  username: string
  avatarUrl: string | null
  createdAt: Date | string
  updatedAt: Date | string
}

export interface ProjectGithubLinkRow {
  projectId: string
  repoOwner: string
  repoName: string
  branch: string
  repoUrl: string
  lastPushedAt: Date | string | null
  lastCommitSha: string | null
  createdAt: Date | string
  updatedAt: Date | string
}

export type BuildPlatform = "android" | "ios"
export type BuildFormat = "aab" | "apk" | "ipa"
export type BuildStatus = "queued" | "dispatching" | "building" | "ready" | "failed"

export interface BuildRow {
  id: string
  projectId: string
  platform: BuildPlatform
  format: BuildFormat
  status: BuildStatus
  version?: string | null
  workflowRunId: string | null
  workflowRunUrl?: string | null
  artifactUrl: string | null
  gitCommitSha: string | null
  error: string | null
  needsIosCredentials?: number | boolean
  createdAt: Date | string
  updatedAt: Date | string
}

export interface ProjectAppIdentityRow {
  projectId: string
  androidPackage: string
  iosBundleId: string
  slug: string
  createdAt: Date | string
  updatedAt: Date | string
}

export interface ExpoConnectionRow {
  id: string
  userId: string
  username: string
  avatarUrl: string | null
  createdAt: Date | string
  updatedAt: Date | string
}

export type WebDeployStatus = "queued" | "dispatching" | "building" | "deploying" | "ready" | "failed"

export interface WebDeploymentRow {
  id: string
  projectId: string
  status: WebDeployStatus
  url: string | null
  lastDeployRunId: string | null
  gitCommitSha: string | null
  workflowRunUrl?: string | null
  lastDeployedAt?: Date | string | null
  error: string | null
  createdAt: Date | string
  updatedAt: Date | string
}

export interface WebDeployRunRow {
  id: string
  deploymentId: string
  projectId: string
  status: WebDeployStatus
  url?: string | null
  workflowRunId: string | null
  workflowRunUrl?: string | null
  gitCommitSha: string | null
  error: string | null
  createdAt: Date | string
  updatedAt: Date | string
}

export type PushStep = "resolving-repo" | "reading-branch" | "building-tree" | "committing" | "updating-branch"

export interface WorkspaceResponse {
  project: {
    id: string
    name: string
    prompt: string
    phase: string
    platform: string | null
    createdAt: string
    assets: Array<{ id: string; name: string; type: string; size: number; url: string | null }>
    screens: unknown[]
    themes: unknown
    dataModel: unknown
    files: Record<string, string>
    backend?: unknown
    backendInfo?: unknown
    backendProviders: BackendProviderStatus[]
    isPublic: boolean
    publicSlug: string | null
    /** The creator's uploaded design.md, or null while the built-in default applies. */
    designDoc: string | null
  }
  messages: unknown[]
}


/** The file a repair rewrote; a screen's code is kept by its id, any other file by its path. */
export interface RepairedFile {
  path: string
  code: string
  screenId?: string
}

/** What "Fix this error" answers: the rewritten file or why nothing was changed, plus the chat messages that say so. */
export type FixDeviceErrorResult =
  | ({ fixed: true } & RepairedFile & { messages?: StoredMessage[] })
  | { fixed: false; reason?: string; messages?: StoredMessage[] }

/** One distinct error the phone preview reported for a project, counted (`count`) instead of repeated. */
export interface DeviceErrorEntry {
  id: number
  message: string
  stack: string | null
  /** "global": nothing caught it; "react": a React error boundary did; "promise": a rejected promise nobody handled. */
  source: "global" | "react" | "promise"
  fatal: boolean
  platform: "ios" | "android" | null
  /** The phone the error was last seen on, when it said. */
  device: DeviceInfo | null
  count: number
  /** Tries of "Fix this error" so far (it stops at 2) and what the last one did. */
  fixAttempts: number
  fixNote: string | null
  firstSeenAt: string
  lastSeenAt: string
}

/** One change to a user's credit balance (signup grant, top-up, or the charge for a run). `amount` is signed. */
export interface CreditLedgerEntry {
  id: number
  /** images: AI photos, a build's seed photos as one entry or one image made in the editor. app_ai: the AI a generated app used through Tendril's AI. */
  kind: "signup" | "topup" | "usage" | "images" | "app_ai"
  amount: number
  projectId: string | null
  /** null when the entry isn't tied to a project, or the project has since been deleted. */
  projectName: string | null
  createdAt: string
}

export interface CreditLedgerPage {
  entries: CreditLedgerEntry[]
  /** Pass as `?cursor=` for the next page; null on the last one. */
  nextCursor: number | null
}

/** An account connection that works today; the Integrations page lists the rest as coming soon. */
/** An account connection: GitHub, Expo, or a backend provider (BACKEND_PROVIDERS). */
export type LiveIntegrationId = "github" | "expo" | BackendProviderId

/** A project that uses a connection, and how (its repository, its backend project, its builds). */
export interface IntegrationProject {
  id: string
  name: string
  detail: string
}

export interface IntegrationStatus {
  /** This server has the client credentials to connect it at all. */
  configured: boolean
  connected: boolean
  /** The connected account's name, where the service tells us one. */
  account: string | null
  projects: IntegrationProject[]
}

/** GET /api/integrations */
export interface IntegrationsView {
  accounts: Record<LiveIntegrationId, IntegrationStatus>
  /** Apps that send push notifications; `detail` says whether their Firebase file is in. Set up per app, in its workspace. */
  pushApps: (IntegrationProject & { ready: boolean })[]
}

/**
 * GET /api/projects/:id/server-keys: the keys the app's server side declares, and which are set in its backend's
 * secret store. Values never leave the backend. `backend` is "none" until the app has a ready backend of its own that
 * keeps keys; `provider` is that backend's name.
 */
export interface ServerKeysView {
  backend: "none" | "ready"
  provider: string | null
  keys: { name: string; label: string; help: string | null; url: string | null; set: boolean }[]
}

/**
 * GET /api/projects/:id/people: the app's roles and who has each, kept in its backend. `backend` is "none" until the
 * app has a ready backend of its own that keeps roles; `joining` says how someone gets the role; `self`: they took it.
 */
export interface PeopleView {
  backend: "none" | "ready"
  provider: string | null
  roles: { name: string; label: string; joining: string; people: { id: string; name: string; email: string; self: boolean }[] }[]
}

/**
 * GET /api/projects/:id/ai: the AI behind the app's `server.ai`. `source` is which AI its server uses: Tendril's
 * (paid with the creator's credits, at most `dailyCap` a day) or the creator's own OpenAI-compatible provider. Keys
 * never leave the backend. `tendrilAvailable` is false when this Tendril server can't be reached by app servers.
 */
export interface AppAiView {
  declared: boolean
  backend: "none" | "ready"
  provider: string | null
  source: "tendril" | "own" | null
  /** Whether the own provider's base URL and model are set (their values are never returned). */
  baseUrlSet: boolean
  modelSet: boolean
  dailyCap: number | null
  /** Credits the app's AI used today (UTC), to one decimal. */
  spentToday: number
  tendrilAvailable: boolean
}

/** PUT /api/projects/:id/ai. With "own", leaving `apiKey`, `baseUrl` or `model` out keeps what is already set; DELETE clears them all. */
export type AppAiSettings = { source: "tendril"; dailyCap: number } | { source: "own"; apiKey?: string; baseUrl?: string; model?: string }

/** GET /api/projects/:id/store-settings: what the store build will use, and what is still missing. */
export interface StoreSettingsView {
  /** null means the app's own name (`appName`) is used. */
  displayName: string | null
  appName: string
  privacyUrl: string | null
  supportUrl: string | null
  /** The app's Apple ID in App Store Connect, saved from the last iOS submission. */
  ascAppId: string | null
  splashBackground: string | null
  permissionText: Record<string, string>
  /** Short-lived signed URLs for showing the uploaded images; null when none is uploaded. */
  iconUrl: string | null
  splashUrl: string | null
  bundleId: string
  /** True once a native build has succeeded: the stores tie the app to its bundle ID. */
  bundleIdLocked: boolean
  /** The permissions this app asks for, so the dialog shows only those. */
  permissions: { id: string; label: string; hint: string }[]
  /** Present when the app sends push notifications: its rules in plain words, and the Firebase setup Android needs. */
  push: {
    rules: string[]
    /** The Android package the Firebase app must be registered with. */
    packageName: string
    /** From the uploaded google-services.json; null when none is uploaded. */
    firebaseProject: string | null
    /** Why the uploaded file doesn't fit the app (e.g. the bundle ID changed since). */
    firebaseProblem: string | null
  } | null
  readiness: { id: string; level: "error" | "warn"; message: string }[]
}

/** PUT /api/projects/:id/store-settings. Omitted fields stay as they are; an empty string clears a text field. */
export interface StoreSettingsUpdate {
  displayName?: string
  privacyUrl?: string
  supportUrl?: string
  splashBackground?: string
  permissionText?: Record<string, string>
  bundleId?: string
  /** The text of google-services.json; "" removes it. */
  googleServices?: string
}

export type OtaUpdateStatus = "queued" | "dispatching" | "publishing" | "ready" | "failed"

/** An over-the-air update pushed to the project's installed production builds. */
export interface OtaUpdateRow {
  id: string
  message: string
  status: OtaUpdateStatus
  groupId: string | null
  workflowRunUrl: string | null
  error: string | null
  createdAt: string
  finishedAt: string | null
}

/** GET /api/projects/:id/updates. `build` is the installed build updates reach; null until one exists. */
export interface OtaUpdatesView {
  updates: OtaUpdateRow[]
  build: { id: string; platform: BuildPlatform; version: string; finishedAt: string | null } | null
}

export type StoreCredentialKind = "apple_asc_key" | "google_play_sa"

/** A saved store key, without its secret. */
export interface StoreCredentialView {
  id: string
  kind: StoreCredentialKind
  label: string
  /** The App Store Connect key id, or the service account's email. */
  publicId: string
  createdAt: string
  lastValidatedAt: string | null
}

/** POST /api/store-credentials. */
export type StoreCredentialInput =
  | { kind: "apple_asc_key"; label?: string; keyId: string; issuerId: string; p8: string }
  | { kind: "google_play_sa"; label?: string; json: string }

export type StoreSubmissionStatus = "queued" | "dispatching" | "submitting" | "submitted" | "failed"

export interface StoreSubmissionRow {
  id: string
  buildId: string
  platform: BuildPlatform
  track: string | null
  status: StoreSubmissionStatus
  workflowRunUrl: string | null
  error: string | null
  createdAt: string
  finishedAt: string | null
}

/** POST /api/projects/:id/builds/:buildId/submit. */
export interface SubmitBuildRequest {
  credentialId: string
  /** Google Play only; defaults to internal. */
  track?: string
  /** iOS only; required the first time, then remembered in the store settings. */
  ascAppId?: string
}

/** POST /api/projects/:id/github/pull. */
export type GithubPullResult =
  | { status: "up_to_date" }
  /** The repo moved on, but only files Tendril doesn't pull (config, docs, CI) changed. */
  | { status: "no_app_changes"; skipped: string[] }
  | { status: "pulled"; version: number; changed: string[]; skipped: string[] }

/** A native package people asked for that no Tendril app has yet, as GET /api/native-releases lists it. */
export interface NativePackageRequestEntry {
  name: string
  version: string
  /** pending: the gate wants a person's decision; building: in a Tendril app build that has started. */
  status: "pending" | "approved" | "building" | "released" | "rejected"
  /** Why the gate didn't approve it on its own. */
  reasons: string[]
  requestCount: number
  /** The Tendril app version that carries it, once a build has started for it. */
  since: number | null
  firstRequestedAt: string
  lastRequestedAt: string
}
