// Pure decision logic for lib/agent/orchestrator.ts's screen build loop, kept
// separate so it can be unit tested without the rest of the agent's imports.

import type { AppPlan, GeneratedScreen } from "@app/shared/agent/types"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { isAppOwned } from "@app/shared/verify/ownership"

export type RegenOutcome = {
  patch: Partial<GeneratedScreen>
  /** The regeneration failed, but a previous ready version was kept instead of erroring. */
  kept: boolean
  /** The regeneration failed and there was nothing to fall back to. */
  failed: boolean
}

/**
 * Decides what a screen's build slot ends with. A screen that was ready
 * before this run and fails to regenerate keeps its previous code and state
 * rather than becoming an error, so one bad attempt never breaks a working screen.
 */
export function regenOutcome(prev: GeneratedScreen | undefined, path: string, code: string, error: string | undefined): RegenOutcome {
  if (code) return { patch: { state: "ready", code, path, error: undefined }, kept: false, failed: false }
  if (prev?.state === "ready" && prev.code) {
    return { patch: { state: "ready", code: prev.code, path: prev.path ?? path, error: undefined }, kept: true, failed: false }
  }
  return { patch: { state: "error", error }, kept: false, failed: true }
}

/**
 * The new files a verified screen change wrote besides the screen itself: a
 * long screen split into components/<screen-id>/<Part>.tsx, a lib/ helper.
 * They passed the gates together with the screen, which imports them, so
 * they're kept with it. Edits to files that already existed are not: screens
 * build in parallel, and a shared file isn't one screen's to change.
 */
export function screenSideFiles(screenPath: string, before: Record<string, string>, after: Record<string, string>, changed: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of changed) if (p !== screenPath && !p.startsWith("app/") && isAppOwned(p) && !(p in before) && after[p] !== undefined) out[p] = after[p]
  return out
}

/** The stored project's side files (see screenSideFiles, and helpers later edits added): not screens, not shell files. Screens that survive a rebuild still import them. */
export function storedSideFiles(files: Record<string, string>, isShellFile: (path: string) => boolean): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([p]) => !p.startsWith("app/") && isAppOwned(p) && !isShellFile(p)))
}


/**
 * Access rules, per-user derived fields, "unique per owner" sets, notify rules, scheduled pushes and payments (data-model-types.ts) all need a
 * signed-in creator, which breaks (or silently shows nothing in) an app with no way to sign in. So the
 * AI's choice is kept only when the plan has a sign-in or sign-up screen; otherwise every collection
 * stays open and plain, as before these existed.
 */
const SIGN_IN = /\b(sign[- ]?in|sign[- ]?up|log[- ]?in|register|create (an )?account|authenticat)/i

export function withAccountFeaturesIfSignIn(plan: AppPlan, data: DataModel): DataModel {
  if (plan.screens.some((s) => SIGN_IN.test(`${s.id} ${s.name} ${s.purpose}`))) return data
  return {
    ...data,
    collections: data.collections.map(({ access: _a, derived: _d, unique: _u, notify: _n, payment: _p, schedule, ...rest }) => {
      // Setting fields and deleting records on a clock needs nobody signed in.
      const kept = schedule?.filter((rule) => !rule.notify)
      return kept?.length ? { ...rest, schedule: kept } : rest
    }),
  }
}
