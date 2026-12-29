import { sql } from "drizzle-orm";
import { bigserial, boolean, customType, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { SpanKind, SpanStatus } from "@app/shared/trace-types";

const bytes = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// `id` is the identity provider's user id (a Supabase Auth id).
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name"),
  email: text("email").notNull(),
  credits: integer("credits").notNull().default(30),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type ProjectAsset = {
  id: string;
  name: string;
  type: string;
  size: number;
  /** Object key in the storage bucket. */
  key: string;
};

// Mirrors the live `projects` table. Not managed by drizzle-kit here (see tablesFilter).
export const projects = pgTable("projects", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tagline: text("tagline"),
  description: text("description"),
  category: text("category").default("General"),
  platform: text("platform").default("iOS & Android"),
  screensCount: integer("screens_count").default(1),
  status: text("status").default("ready"),
  themeColor: text("theme_color").default("#8b5cf6"),
  gradient: text("gradient"),
  previewScreens: jsonb("preview_screens"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  prompt: text("prompt"),
  assets: jsonb("assets").$type<ProjectAsset[]>(),
  engine: text("engine").notNull().default("legacy"),
  currentVersion: integer("current_version").notNull().default(0),
  // Created by db/sql/project-visibility.sql (npm run db:sql).
  isPublic: boolean("is_public").notNull().default(false),
  publicSlug: text("public_slug").unique(),
  // Created by db/sql/project-design-doc.sql (npm run db:sql). Null = the built-in default design.
  designDoc: text("design_doc"),
});

// Mirrors the live `messages` table (the project's chat history).
export const messages = pgTable("messages", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  sender: text("sender").notNull(),
  text: text("text").notNull(),
  plan: jsonb("plan"),
  screenGenerated: jsonb("screen_generated"),
  suggestions: jsonb("suggestions"),
  type: text("type").default("standard"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  pipelineData: jsonb("pipeline_data"),
});

export type Project = typeof projects.$inferSelect;

// ---------------------------------------------------------------- agent runs
// One row per agent run (planning, building, editing, repair). The partial
// unique index allows a single active run per project across every server
// instance. Created by db/sql/agent-jobs.sql (npm run db:sql).
export type AgentRunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** "agent" runs stream to the workspace; "repair" and "canvas-edit" only hold the project lock. */
    kind: text("kind").notNull().default("agent"),
    /** What the worker should do: { task, action }. */
    input: jsonb("input"),
    status: text("status").$type<AgentRunStatus>().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_runs_one_active_per_project")
      .on(t.projectId)
      .where(sql`status in ('queued', 'running')`),
    index("agent_runs_project_created").on(t.projectId, t.createdAt),
  ]
);

// The events a run emits, in order. The worker appends; the workspace's SSE
// stream follows them by seq, so a run streams live no matter where it runs.
export const agentEvents = pgTable(
  "agent_events",
  {
    runId: text("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    event: jsonb("event").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.seq] })]
);

export type AgentRunRow = typeof agentRuns.$inferSelect;

// One row per model call, tagged with the run and build step that made it
// (lib/usage). No foreign keys: spend history outlives a deleted project.
// Created by db/sql/llm-usage.sql (npm run db:sql).
export const llmUsage = pgTable(
  "llm_usage",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: text("run_id"),
    projectId: text("project_id"),
    step: text("step"),
    screenId: text("screen_id"),
    /** A call that only fixed our own failed draft: never billed. */
    isRepair: boolean("is_repair").notNull().default(false),
    agent: text("agent").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    reasoningTokens: integer("reasoning_tokens").notNull().default(0),
    costInr: doublePrecision("cost_inr"),
    promptCostInr: doublePrecision("prompt_cost_inr"),
    completionCostInr: doublePrecision("completion_cost_inr"),
    ms: integer("ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("llm_usage_project_created").on(t.projectId, t.createdAt), index("llm_usage_run").on(t.runId)]
);

// One row per turn, step, model call or check of the builder agent, for the admin's traces (services/tracing).
// No foreign keys: agent_runs rows are deleted after 2 days, and a write must not fail for a project gone meanwhile.
export type SpanContentRefs = { input?: string[]; tools?: string; output?: string };

export const agentSpans = pgTable(
  "agent_spans",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    turnId: text("turn_id").notNull(),
    parentId: text("parent_id"),
    kind: text("kind").$type<SpanKind>().notNull(),
    name: text("name").notNull(),
    status: text("status").$type<SpanStatus>().notNull(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms"),
    queueMs: integer("queue_ms"),
    firstTokenMs: integer("first_token_ms"),
    model: text("model"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cachedTokens: integer("cached_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    costInr: doublePrecision("cost_inr"),
    finishReason: text("finish_reason"),
    attrs: jsonb("attrs").$type<Record<string, unknown>>(),
    /** Hashes into trace_blobs; emptied after 14 days. */
    content: jsonb("content").$type<SpanContentRefs>(),
  },
  (t) => [index("agent_spans_project_started").on(t.projectId, t.startedAt), index("agent_spans_turn").on(t.turnId), index("agent_spans_started").on(t.startedAt)]
);

export type AgentSpanRow = typeof agentSpans.$inferSelect;

/** What spans sent and received, gzipped and stored once by its hash. */
export const traceBlobs = pgTable("trace_blobs", {
  hash: text("hash").primaryKey(),
  data: bytes("data").notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }).defaultNow().notNull(),
});

// Every change to users.credits: signup grant, top-up, the charge for one agent run, AI photos, or the AI a generated app used (services/credits).
// No foreign keys: billing history outlives a deleted user. Managed by drizzle (migration 0011 also adds the one-charge-per-run partial unique index).
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").notNull(),
    /** Signed: positive adds credits, negative spends them. */
    amount: integer("amount").notNull(),
    kind: text("kind").$type<"signup" | "topup" | "usage" | "images" | "app_ai">().notNull(),
    runId: text("run_id"),
    projectId: text("project_id"),
    costInr: doublePrecision("cost_inr"),
    /** The Razorpay payment a top-up came from; unique (migration 0015), so a payment credits once however often it is reported. */
    paymentId: text("payment_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("credit_ledger_user_created").on(t.userId, t.createdAt), uniqueIndex("credit_ledger_payment").on(t.paymentId)]
);

// A Razorpay order we created for a credit pack. The credits come from here, never from anything the client or a webhook says.
export const paymentOrders = pgTable("payment_orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  credits: integer("credits").notNull(),
  amountPaise: integer("amount_paise").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ---------------------------------------------------------------- app snapshots
// Every committed version of a project's app document (lib/app-runtime/app-doc.ts).
// projects.current_version points at the head; restoring copies an older
// doc back onto the head and adds a new snapshot on top, so history is never
// rewritten. Created by db/sql/snapshots.sql (npm run db:sql).
export const appSnapshots = pgTable(
  "app_snapshots",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    parentVersion: integer("parent_version"),
    doc: jsonb("doc").notNull(),
    author: text("author"),
    intent: text("intent"),
    runId: text("run_id"),
    /** Filled in from Phase 2 onward (gate results); unused until then. */
    verified: jsonb("verified"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("app_snapshots_project_version").on(t.projectId, t.version),
    index("app_snapshots_project_created").on(t.projectId, t.createdAt),
  ]
);

export type AppSnapshotRow = typeof appSnapshots.$inferSelect;

// ---------------------------------------------------------------- sessions
/**
 * The builder's own sign-in sessions (services/identity). Supabase Auth only checks the password;
 * the cookie holds a random token and only its SHA-256 is stored, so a leaked table can't be
 * replayed as cookies. No FK to `users`: the session is issued before `ensureUser` writes the row.
 */
export const userSessions = pgTable(
  "user_sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").notNull(),
    email: text("email").notNull(),
    name: text("name"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("user_sessions_user_id").on(t.userId)]
);

// ---------------------------------------------------------------- app backends
// Created by db/sql/app-backends.sql (npm run db:sql). Secrets are encrypted at rest.

/** A user's account link to a backend provider (an OAuth-style authorization); one per user and provider, connecting again replaces it. Provider-neutral: anything provider-specific goes in `meta`. */
export const providerConnections = pgTable(
  "provider_connections",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** An id from shared/app-backend/providers.ts. */
    provider: text("provider").notNull(),
    accessTokenEnc: text("access_token_enc").notNull(),
    /** Only for providers whose access tokens expire. */
    refreshTokenEnc: text("refresh_token_enc"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Provider-specific, non-secret values, e.g. the provider's own URLs. */
    meta: jsonb("meta").$type<Record<string, string>>().notNull().default({}),
    /** "active", or "revoked" once the provider rejected the token (the user disconnected the app). */
    status: text("status").notNull().default("active"),
    connectedAt: timestamp("connected_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.provider] })]
);

export type BackendStatus = "provisioning" | "ready" | "error";

/** The backend a generated app runs on: a project on `provider` (an id from shared/app-backend/providers.ts) with its services. */
export const appBackends = pgTable("app_backends", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("supabase"),
  status: text("status").$type<BackendStatus>().notNull().default("provisioning"),
  externalProjectId: text("external_project_id"),
  externalProjectName: text("external_project_name"),
  services: jsonb("services").$type<string[]>().notNull().default([]),
  /** The provider project's credentials (keys defined by the provider), encrypted. Server only. */
  envEnc: text("env_enc"),
  /** Public key built apps send to /api/app-runtime/[projectId]/data. Not a secret (it ships in the app); disconnecting the backend deletes the row, which revokes it. */
  appKey: text("app_key"),
  /** Data model hash the database tables were last synced to. */
  schemaHash: text("schema_hash"),
  /** Hash of the server side last deployed for the manifest's `server` section (Edge Functions and their SQL); null before any. */
  serverHash: text("server_hash"),
  error: text("error"),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type AppBackendRow = typeof appBackends.$inferSelect;

/**
 * Tendril's AI for a generated app (manifest `server.ai`): the app's server side calls /api/app-ai/:projectId with a
 * token and the project's owner pays in credits. One row per app that chose Tendril's AI; deleting it revokes the token.
 */
export const appAiAccess = pgTable("app_ai_access", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  /** sha256 of the token the app's server sends. The token itself is only in the app backend's secret store. */
  tokenHash: text("token_hash").notNull(),
  /** Credits the app may spend in a UTC day. */
  dailyCap: integer("daily_cap").notNull(),
  /** The UTC day (YYYY-MM-DD) `spentToday` counts. */
  day: text("day").notNull().default(""),
  spentToday: doublePrecision("spent_today").notNull().default(0),
  /** Credits used but not charged yet: a call costs a fraction of a credit, and the ledger takes whole ones. */
  owed: doublePrecision("owed").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ---------------------------------------------------------------- image library
// Curated image library for seed images, pre-populated in ImageKit with category/
// description/tags and queried via Postgres full-text search.
// Created by db/sql/image-library.sql (npm run db:sql).
const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const imageLibrary = pgTable(
  "image_library",
  {
    id: text("id").primaryKey(),
    imagekitFileId: text("imagekit_file_id").notNull().unique(),
    url: text("url").notNull(),
    category: text("category").notNull(),
    description: text("description"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    search: tsvector("search"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("image_library_search_idx").using("gin", t.search),
    index("image_library_category_idx").on(t.category),
  ]
);

export type ImageLibraryRow = typeof imageLibrary.$inferSelect;
export type NewImageLibraryRow = typeof imageLibrary.$inferInsert;

export const imageLibraryMisses = pgTable(
  "image_library_misses",
  {
    id: text("id").primaryKey(),
    query: text("query").notNull().unique(),
    collectionLabel: text("collection_label"),
    subject: text("subject"),
    hitCount: integer("hit_count").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("image_library_misses_hit_count_idx").on(t.hitCount),
  ]
);

export type ImageLibraryMissRow = typeof imageLibraryMisses.$inferSelect;
export type NewImageLibraryMissRow = typeof imageLibraryMisses.$inferInsert;

// Background queue of AI-generated seed photos. A build hands the app each photo's final ImageKit URL up
// front; the worker (services/image-jobs) generates the image and uploads it to exactly that path.
export const imageJobs = pgTable(
  "image_jobs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    category: text("category"),
    // pending | done | failed
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    error: text("error"),
    /** The photo came from the AI gateway, which users pay for (a flat credit each); Cloudflare's free allowance is not. */
    paid: boolean("paid").notNull().default(false),
    /** What the photo cost us, from the gateway's price list; null when free or unreadable. */
    costInr: doublePrecision("cost_inr"),
    /** When the photo was charged to the project's owner: set in the same step that takes the credits, so a photo is charged once, restart or not. */
    chargedAt: timestamp("charged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("image_jobs_due_idx").on(t.status, t.nextAttemptAt)]
);

export type ImageJobRow = typeof imageJobs.$inferSelect;
export type NewImageJobRow = typeof imageJobs.$inferInsert;

// Native packages people asked for that no Tendril app carries yet. A package is queued once, however many ask; once approved
// it goes into the next Tendril app build, and "released" rows (with the app version that has them) extend the native catalog.
export const nativePackageRequests = pgTable("native_package_requests", {
  name: text("name").primaryKey(),
  version: text("version").notNull(),
  // pending (waiting for a person) | approved | building | released | rejected
  status: text("status").notNull().default("pending"),
  // What kept it from being approved on its own, shown to the person who decides.
  reasons: text("reasons").array().notNull().default([]),
  requestCount: integer("request_count").notNull().default(1),
  // The Tendril app version that carries it: set when a build is started for it, and it counts as released once that build is uploaded.
  since: integer("since"),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  // When a build was last started for it, kept after a failure: it paces the daily build and times out one that never reports.
  buildStartedAt: timestamp("build_started_at", { withTimezone: true }),
  firstRequestedAt: timestamp("first_requested_at", { withTimezone: true }).defaultNow().notNull(),
  lastRequestedAt: timestamp("last_requested_at", { withTimezone: true }).defaultNow().notNull(),
});

export type NativePackageRequestRow = typeof nativePackageRequests.$inferSelect;

// ---------------------------------------------------------------- GitHub export
export const githubConnections = pgTable("github_connections", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  accessTokenEnc: text("access_token_enc").notNull(),
  githubLogin: text("github_login").notNull(),
  githubUserId: integer("github_user_id").notNull(),
  scope: text("scope").notNull(),
  status: text("status").notNull().default("active"), // "active" | "revoked"
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type GithubConnectionRow = typeof githubConnections.$inferSelect;
export type NewGithubConnectionRow = typeof githubConnections.$inferInsert;

export const projectGithubLinks = pgTable("project_github_links", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  repoOwner: text("repo_owner").notNull(),
  repoName: text("repo_name").notNull(),
  lastBranch: text("last_branch").notNull(),
  lastCommitSha: text("last_commit_sha"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ProjectGithubLinkRow = typeof projectGithubLinks.$inferSelect;
export type NewProjectGithubLinkRow = typeof projectGithubLinks.$inferInsert;

// ---------------------------------------------------------------- Publish / EAS builds
export type BuildPlatform = "android" | "ios";
export type BuildFormat = "aab" | "apk" | "ipa";
export type BuildStatus = "queued" | "dispatching" | "building" | "ready" | "failed";

export const builds = pgTable(
  "builds",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: text("platform").$type<BuildPlatform>().notNull(),
    format: text("format").$type<BuildFormat>().notNull(),
    version: text("version").notNull(),
    status: text("status").$type<BuildStatus>().notNull().default("queued"),
    repoOwner: text("repo_owner"),
    repoName: text("repo_name"),
    workflowRunId: text("workflow_run_id"),
    workflowRunUrl: text("workflow_run_url"),
    easBuildId: text("eas_build_id"),
    artifactUrl: text("artifact_url"),
    error: text("error"),
    needsIosCredentials: integer("needs_ios_credentials").notNull().default(0),
    /** services/publish/native-hash.ts of what was built: an OTA update must match it. Null for builds before OTA. */
    nativeHash: text("native_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("builds_one_active_per_target")
      .on(t.projectId, t.platform, t.format)
      .where(sql`status in ('queued', 'dispatching', 'building')`),
    index("builds_project_created").on(t.projectId, t.createdAt),
  ]
);

export type BuildRow = typeof builds.$inferSelect;
export type NewBuildRow = typeof builds.$inferInsert;

export type OtaUpdateStatus = "queued" | "dispatching" | "publishing" | "ready" | "failed";

// An over-the-air update (EAS Update) pushed to the project's installed production builds. Published by a GitHub
// Actions workflow in the creator's repo, like builds; one in flight per project.
export const otaUpdates = pgTable(
  "ota_updates",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    status: text("status").$type<OtaUpdateStatus>().notNull().default("queued"),
    /** Equal to the native hash of the build it targets (checked before publishing). */
    nativeHash: text("native_hash").notNull(),
    /** The EAS update group id, once published. */
    groupId: text("group_id"),
    workflowRunId: text("workflow_run_id"),
    workflowRunUrl: text("workflow_run_url"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("ota_updates_one_active_per_project")
      .on(t.projectId)
      .where(sql`status in ('queued', 'dispatching', 'publishing')`),
    index("ota_updates_project_created").on(t.projectId, t.createdAt),
  ]
);

export type OtaUpdateRow = typeof otaUpdates.$inferSelect;

export type StoreCredentialKind = "apple_asc_key" | "google_play_sa";

// A creator's App Store Connect API key or Google Play service-account key, used to submit their builds to the
// stores. Per user, so one key serves all their apps. `secretEnc` is services/crypto/secret-box.ts ciphertext.
export const storeCredentials = pgTable(
  "store_credentials",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<StoreCredentialKind>().notNull(),
    label: text("label").notNull(),
    secretEnc: text("secret_enc").notNull(),
    /** Safe to show: the ASC key id, or the service account's email. */
    publicId: text("public_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastValidatedAt: timestamp("last_validated_at", { withTimezone: true }),
  },
  (t) => [index("store_credentials_user").on(t.userId)]
);

export type StoreCredentialRow = typeof storeCredentials.$inferSelect;

export type StoreSubmissionStatus = "queued" | "dispatching" | "submitting" | "submitted" | "failed";

// A build sent to App Store Connect or Google Play with `eas submit`, by a workflow in the creator's repo.
export const storeSubmissions = pgTable(
  "store_submissions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    buildId: text("build_id")
      .notNull()
      .references(() => builds.id, { onDelete: "cascade" }),
    platform: text("platform").$type<BuildPlatform>().notNull(),
    /** Google Play track; null for iOS (TestFlight). */
    track: text("track"),
    status: text("status").$type<StoreSubmissionStatus>().notNull().default("queued"),
    workflowRunId: text("workflow_run_id"),
    workflowRunUrl: text("workflow_run_url"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("store_submissions_one_active_per_build")
      .on(t.buildId)
      .where(sql`status in ('queued', 'dispatching', 'submitting')`),
    index("store_submissions_project_created").on(t.projectId, t.createdAt),
  ]
);

export type StoreSubmissionRow = typeof storeSubmissions.$inferSelect;

export const projectAppIdentities = pgTable("project_app_identities", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  androidPackage: text("android_package").notNull(),
  iosBundleId: text("ios_bundle_id").notNull(),
  easProjectId: text("eas_project_id"),
  expoOwner: text("expo_owner"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ProjectAppIdentityRow = typeof projectAppIdentities.$inferSelect;
export type NewProjectAppIdentityRow = typeof projectAppIdentities.$inferInsert;

// What the creator sets for the store build: home-screen name, icon and splash (S3 keys), the texts iOS shows when
// the app asks for a permission, and the listing URLs. Applied to app.json on every export (services/store).
export const projectStoreSettings = pgTable("project_store_settings", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  displayName: text("display_name"),
  iconKey: text("icon_key"),
  splashKey: text("splash_key"),
  splashBackground: text("splash_background"),
  privacyUrl: text("privacy_url"),
  supportUrl: text("support_url"),
  /** The app's Apple ID in App Store Connect (a number); `eas submit` needs it to run without prompts. */
  ascAppId: text("asc_app_id"),
  /** Keyed by permission id from shared/app-project/store-readiness.ts. */
  permissionText: jsonb("permission_text").$type<Record<string, string>>().notNull().default({}),
  /** The creator's google-services.json, for push on Android. Not a secret: every installed app carries it. */
  googleServices: text("google_services"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ProjectStoreSettingsRow = typeof projectStoreSettings.$inferSelect;

export const expoConnections = pgTable("expo_connections", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  accessTokenEnc: text("access_token_enc").notNull(),
  expoUsername: text("expo_username"),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ExpoConnectionRow = typeof expoConnections.$inferSelect;
export type NewExpoConnectionRow = typeof expoConnections.$inferInsert;

export type WebDeployStatus = "queued" | "dispatching" | "building" | "deploying" | "ready" | "failed";

// Current-state pointer: one row per project, holding the live URL (preserved across
// republishes) and the in-flight status of whichever run `currentRunId` points at.
export const webDeployments = pgTable("web_deployments", {
  projectId: text("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").$type<WebDeployStatus>().notNull().default("queued"),
  url: text("url"), // live production URL once ready; preserved across republishes
  repoOwner: text("repo_owner"),
  repoName: text("repo_name"),
  workflowRunId: text("workflow_run_id"),
  workflowRunUrl: text("workflow_run_url"),
  /** The web_deploy_runs.id this pointer is currently tracking; guards against a late webhook from a superseded run. */
  currentRunId: text("current_run_id"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
  lastDeployedAt: timestamp("last_deployed_at", { withTimezone: true }),
});

export type WebDeploymentRow = typeof webDeployments.$inferSelect;
export type NewWebDeploymentRow = typeof webDeployments.$inferInsert;

// Append-only history of web deploy attempts (one row per Publish/Republish click),
// analogous to `builds` for native builds. `webDeployments` above is the current-state
// pointer derived from the latest run; this table is what the "Deployment History" list reads.
export const webDeployRuns = pgTable(
  "web_deploy_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: text("status").$type<WebDeployStatus>().notNull().default("queued"),
    url: text("url"),
    repoOwner: text("repo_owner"),
    repoName: text("repo_name"),
    workflowRunId: text("workflow_run_id"),
    workflowRunUrl: text("workflow_run_url"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("web_deploy_runs_project_created").on(t.projectId, t.createdAt)]
);

export type WebDeployRunRow = typeof webDeployRuns.$inferSelect;
export type NewWebDeployRunRow = typeof webDeployRuns.$inferInsert;

// Errors the phone preview (Expo Go) reported for a project. One row per distinct error (its signature), counted,
// so a render loop is one row with a big count rather than thousands (services/device/errors.ts).
export const deviceErrors = pgTable(
  "device_errors",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    signature: text("signature").notNull(),
    message: text("message").notNull(),
    stack: text("stack"),
    /** "global" for an uncaught error, "react" for one a React error boundary caught, "promise" for a rejection nobody handled. */
    source: text("source").notNull(),
    fatal: boolean("fatal").notNull().default(false),
    platform: text("platform"),
    /** The phone the error was last seen on: window size, text size, system version (shared/preview/device-info.ts). */
    device: jsonb("device"),
    count: integer("count").notNull().default(1),
    /** How many times "Fix this error" has run for this error; after 2 it stops calling the model. */
    fixAttempts: integer("fix_attempts").notNull().default(0),
    /** What the last attempt did, shown to the person when it gives up. */
    fixNote: text("fix_note"),
    /** Set when a fix changed the code; the error leaves the list but the row stays so the attempt count survives if the phone reports it again (which clears this). */
    fixedAt: timestamp("fixed_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("device_errors_project_signature").on(t.projectId, t.signature)]
);


