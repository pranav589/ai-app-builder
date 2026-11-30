import { AsyncLocalStorage } from "node:async_hooks"

/** Which run and build step a model call belongs to. Carried implicitly because the adapters that make the calls are never handed any of it. */
export type UsageContext = { runId?: string; projectId?: string; step?: string; screenId?: string }

const store = new AsyncLocalStorage<UsageContext>()

/** Runs `fn` with `patch` laid over the surrounding context; parallel callers (screens) each keep their own. */
export function withUsageContext<T>(patch: UsageContext, fn: () => T): T {
  return store.run({ ...store.getStore(), ...patch }, fn)
}

export const currentUsageContext = (): UsageContext => store.getStore() ?? {}
