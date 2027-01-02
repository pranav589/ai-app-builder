// Shared contracts for the verified-code engine. Server and browser safe: no
// Node imports, so this can be imported from client components too.

import type { BackendFeatures } from "@app/shared/app-backend/providers"
import type { BackendConfig } from "@app/shared/app-runtime/app-doc"

export type FileMap = Record<string, string>

export type JsonPatchOp = { op: "add" | "replace"; path: string; value: unknown } | { op: "remove"; path: string }

/** The project as the change gateway sees it. `manifest` is absent only until a project's first migration (lib/manifest/migrate.ts ensureManifest), built lazily from its AppPlan + AppDoc the first time something touches it. */
export interface Workspace {
  manifest?: unknown
  /** The app's backend: a collection a manifest patch adds gets the hook its connected client writes. */
  backend?: BackendConfig
  files: FileMap
  /** The connected backend client's module, absent while data stays on the device; the compiled root layout wraps the app in its queryClient. */
  queryClientModule?: string
  /** What the app's backend does beyond data (push, APIs that need a key); absent while it has no backend of its own. */
  features?: BackendFeatures
  /** Set while the app is being built: the currency every screen written is held to. An edit may show another one on purpose. */
  currency?: string
  /** Extra npm packages the project may import, by exact version (AppDoc.packages). */
  packages?: Record<string, string>
  /** The pre-bundled code of the added packages the files import, by module key. Filled in by the render gates for the run, never stored. */
  packageModules?: Record<string, string>
}

export type FileChange =
  | { path: string; op: "write"; content: string }
  | { path: string; op: "edit"; hunks: { search: string; replace: string }[] }
  | { path: string; op: "delete" }

/** The only thing a model produces. Nothing else writes to a project. */
export interface ChangeSet {
  intent: string
  /** The model says the request can't be done at all (changing no files is then the answer, and `intent` says why). */
  declined?: boolean
  /** RFC 6902 subset; empty until Phase 6 (no manifest to patch yet). */
  manifestPatch: JsonPatchOp[]
  files: FileChange[]
}

export type GateName = "manifest" | "parse" | "policy" | "tsc" | "render" | "responsive" | "bundle" | "uiFreeze"

export interface Diagnostic {
  gate: GateName
  /** "TS2322", "import_not_allowed", "syntax", ... */
  code: string
  /** Readable by people and models. */
  message: string
  /** Only errors block; warnings ride along. */
  severity: "error" | "warning"
  file?: string
  line?: number
  column?: number
  /** e.g. the props type a JSX usage violated. */
  related?: { file: string; line: number; text: string }[]
}

export interface GateResult {
  gate: GateName
  ok: boolean
  ms: number
  diagnostics: Diagnostic[]
  /** What the check did part by part (each screen it mounted), for the admin's traces. */
  steps?: { name: string; startedAt: number; ms: number; problems: number }[]
}

export type RunState =
  | "received"
  | "routed"
  | "planned"
  | "writing"
  | "verifying"
  | "repairing"
  | "committed"
  | "answered"
  | "needs_user"
  | "failed"
