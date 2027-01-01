// Shared by the server (agent runs) and the browser (workspace UI).

import type { ChangeSummary } from "@app/shared/agent/change-summary"
import type { Elevation, LayoutArchetype } from "@app/shared/agent/design"
import type { FontPairingId } from "@app/shared/app-project/fonts"
import type { BackendProviderId } from "@app/shared/app-backend/providers"
import type { DataModel } from "@app/shared/app-runtime/data-model"
import type { AppRole } from "@app/shared/app-runtime/data-model-types"
import type { ThemePackage } from "@app/shared/app-runtime/theme"
import type { ElementRef } from "@app/shared/preview/protocol"
import type { ServerConfig } from "@app/shared/manifest/server"
import type { GateName, RunState } from "@app/shared/verify/types"

export type PlanScreen = {
  /** Stable kebab-case id, e.g. "home". Kept across plan revisions. */
  id: string
  name: string
  purpose: string
  keyElements: string[]
  navigatesTo: string[]
  /** How the screen is reached: a bottom tab, pushed onto the stack, or a modal sheet. */
  presentation: "tab" | "stack" | "modal"
  /** Tab screens only: the tab's icon as an Ionicons outline name from shared/app-project/icons.ts; absent on older plans. */
  icon?: string
  /** Layout archetype the screen follows; absent on plans made before art direction existed. */
  layout?: LayoutArchetype
  /** Stack screens only: the tabs (or drawer items) whose own stacks it opens in, so the tab bar stays under it; one opened from several tabs opens in whichever it was opened from. */
  within?: string[]
  /** Stack screens only: a route group with its own stack, e.g. "auth" for a sign-in flow. */
  group?: string
  /** Stack screens only: the tab it becomes a top tab of, beside that tab's own screen (Upcoming | Past). */
  top?: string
  /** Tab screens with top tabs only: the short label of its own top tab (the tab's title stays the bar's). */
  topLabel?: string
  /** A later step of a flow (pick a time, confirm): the names of what the steps before it chose, passed to it as params instead of a record's id. */
  carries?: string[]
  /** Only people with one of these roles (AppPlan.roles) see it; everyone when absent. */
  roles?: string[]
  /** The one screen of an app with sign-in where people sign out and delete their account (normalizePlan always names one). */
  account?: true
}

/** A kind of person who sees or does what others don't, as the planner names it for this app. */
export type PlanRole = AppRole & {
  /** camelCase, e.g. "cook": what screens and the data model refer to. */
  id: string
  /** What they see and do that others don't, in a sentence. */
  does: string
}

export type DesignDirection = {
  style: string
  /** One distinctive visual motif repeated across screens. Optional: plans made before art direction existed lack it. */
  /** The font pairing from shared/app-project/fonts.ts; absent keeps the system font. */
  fontPairing?: FontPairingId
  signature?: string
  imagery?: string
  elevation?: Elevation
  primaryColor: string
  accentColor: string
  backgroundColor: string
  surfaceColor: string
  textColor: string
  cornerRadius: "sharp" | "soft" | "round"
  typography: string
}

export type AppPlan = {
  appName: string
  summary: string
  targetUsers: string
  coreFeatures: string[]
  design: DesignDirection
  navigation: string
  /** The tab screens are a side drawer's items instead of a bottom tab bar. */
  drawer?: boolean
  screens: PlanScreen[]
  /** npm packages beyond the built-in ones that the app needs, as "name" or "name@version" (installed before the build). */
  packages?: string[]
  /** What a person does with the app, step by step, played in the preview after a build to prove the features work. */
  flows?: UserFlow[]
  /** What people see each other do while they watch ("The customer sees the courier's position move"); the data model has to make it live. */
  together?: string[]
  /** The kinds of people with screens or rights of their own; the ordinary user is not one of them. */
  roles?: PlanRole[]
  /** The one currency the app's amounts are in, as an ISO code; absent when it shows no money, or several currencies. */
  currency?: string
  /** Public APIs without a key that the app reads live: full URLs the person gave or agreed to. */
  apis?: string[]
  /** APIs that need a key, called through the app's own server (the manifest's `server` section). */
  server?: ServerConfig
}

/**
 * One step of a flow the planner writes. Nothing in it depends on wording chosen before the screen exists: `press` and
 * `field` are testIDs the screen `on` must give its controls (checked when it is written), and `expect` is about what
 * the app stored ("saved", holding what was entered into `field` if given) or that the screen changed ("screen").
 */
export type PlannedStep =
  | { open: string }
  | { press: string; on: string }
  | { enter: string; field: string; on: string }
  | { expect: "saved"; field?: string }
  | { expect: "screen" }

/**
 * A step written against an app that already exists (eval checks), or in a plan made before PlannedStep: targets are
 * what a person sees. `see` and `notSee` match text anywhere on the screen (any case); `tap` and `type` match a label
 * or text exactly (any case).
 */
export type LabelStep = { open: string } | { tap: string } | { type: string; into: string } | { see: string } | { notSee: string }

export type FlowStep = PlannedStep | LabelStep

/** A feature as a person uses it, e.g. "Add a habit": open the list, press Add, enter a name, press Save, expect it saved. */
export type UserFlow = { name: string; steps: FlowStep[] }

/** Project lifecycle, stored in projects.status. */
export type AgentPhase = "draft" | "planning" | "awaiting_approval" | "generating" | "ready"

export type ScreenState = "pending" | "generating" | "ready" | "error"

export type GeneratedScreen = {
  id: string
  name: string
  state: ScreenState
  /** Project file of the screen, e.g. "app/(tabs)/home.tsx". */
  path?: string
  /** React Native (Expo Router) source of the screen. */
  code?: string
  /** Hash of the plan entry the html was built from; a changed plan regenerates it. */
  specHash?: string
  error?: string
}

export type BuildProgress = {
  screens: { id: string; name: string; state: ScreenState }[]
}

export type ChatMessageKind = "standard" | "plan" | "build"

export type StoredMessage = {
  id: string
  sender: "user" | "assistant"
  kind: ChatMessageKind
  text: string
  createdAt: string
  plan?: AppPlan
  build?: BuildProgress
  /** Set when this message committed a new version (lib/versions/store.ts). */
  version?: number
  /** A canvas element the creator attached to this (user) message. */
  element?: ElementRef
  /** What an edit changed, for the card under its reply. */
  change?: ChangeSummary
}

/** The app's backend as the workspace shows it. Never carries credentials. */
export type BackendInfo = {
  provider: BackendProviderId
  status: "provisioning" | "ready" | "error"
  projectId: string | null
  projectName: string | null
  services: string[]
  /** False for an app whose calls still go through the builder's server; setting it up again moves it. */
  direct: boolean
  /** "reconnect" when the provider account must be connected again; otherwise a message for the creator. */
  error: string | null
  connectedAt: string | null
}

/** Events streamed from POST /api/projects/[id]/agent as server-sent events. */
export type AgentEvent =
  | { type: "phase"; phase: AgentPhase }
  /** `since` (epoch ms) lets the client count elapsed seconds itself; the server only sends a new event when the label changes. */
  | { type: "status"; text: string; since?: number }
  | { type: "project"; name: string }
  /** The design the first plan follows, picked while the workspace was opening (null: the default design). */
  | { type: "design"; designDoc: string | null }
  | { type: "message_start"; id: string }
  | { type: "text"; id: string; delta: string }
  | { type: "plan_progress"; screens: string[] }
  | { type: "message_done"; message: StoredMessage }
  | { type: "build_start"; message: StoredMessage; screens: GeneratedScreen[] }
  /** The theme package and data model the screens are built on. */
  | { type: "foundation"; themes: ThemePackage; data: DataModel }
  /** Project files other than screens (layouts, components, config), whole set. */
  | { type: "files"; files: Record<string, string> }
  | { type: "screen_start"; id: string; index: number; total: number }
  | { type: "screen_delta"; id: string; delta: string }
  | { type: "screen_done"; screen: GeneratedScreen }
  | { type: "build_progress"; messageId: string; build: BuildProgress }
  | { type: "snapshot"; status: string | null; message?: { id: string; text: string }; screen?: { id: string; code: string } }
  /** The app's backend changed (setting up, connected, failed). */
  | { type: "backend"; backend: BackendInfo }
  /** Verified-engine run state, for the chat and later evaluation. The browser may ignore it. */
  | { type: "run_state"; state: RunState; round?: number }
  /** One verified model call + gate run, logged for inspection and evaluation (Phase 3). */
  | { type: "attempt"; n: number; modelMs: number; gatesMs: number; ok: boolean; failedAt?: GateName; diagnostics?: string; tokens?: { prompt?: number; completion?: number } }
  /** `free`: the run failed, and a failed run is never charged. Absent when the run may still be going. */
  | { type: "error"; message: string; retryable: boolean; free?: boolean }
  | { type: "busy" }
  /**
   * What this run cost the user, sent just before `done` (not sent when there is nothing to report). `freeRepairs` counts the model
   * calls that fixed our own failed drafts and were not charged; absent on events stored before it existed.
   * `failedWork` says part or all of the run failed and was left out of `used`.
   */
  /** photosPending: AI photos the build still has rendering, charged separately when they finish. */
  | { type: "credits"; used: number; freeRepairs?: number; failedWork?: boolean; photosPending?: number }
  | { type: "done" }
