import { AsyncLocalStorage } from "node:async_hooks"

/** Which run and build step a model call belongs to. Carried implicitly because the adapters that make the calls are never handed any of it. */
/** `repair` marks a call that only fixes our own failed draft: it is recorded but never billed (services/credits). */
/** `background` marks a build's work (many calls nobody waits on one by one), which yields to an edit or a reply (limiter.ts). */
export type UsageContext = { runId?: string; projectId?: string; step?: string; screenId?: string; repair?: boolean; waived?: Waived; background?: boolean }

/** The work a run paid the model for but did not deliver; its calls are not billed (services/credits). */
export type Waived = { all: boolean; screens: Set<string> }
export const nothingWaived = (): Waived => ({ all: false, screens: new Set() })

const store = new AsyncLocalStorage<UsageContext>()

/** Runs `fn` with `patch` laid over the surrounding context; parallel callers (screens) each keep their own. */
export function withUsageContext<T>(patch: UsageContext, fn: () => T): T {
  return store.run({ ...store.getStore(), ...patch }, fn)
}

export const currentUsageContext = (): UsageContext => store.getStore() ?? {}

export const inBackground = (): boolean => store.getStore()?.background === true

/** The run delivered nothing that was asked for. A no-op outside a run. */
export function waiveRun(): void {
  const waived = store.getStore()?.waived
  if (waived) waived.all = true
}

/** How a screen's build ended: a failed one is not billed, unless a later try in the same run gets it built. */
export function settleScreen(screenId: string, built: boolean): void {
  const screens = store.getStore()?.waived?.screens
  if (built) screens?.delete(screenId)
  else screens?.add(screenId)
}
