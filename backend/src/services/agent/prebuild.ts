import { createHash } from "node:crypto"
import { eq } from "drizzle-orm"

import { db, llmUsage } from "@/db"
import type { AppPlan } from "@app/shared/agent/types"
import { usageFlushed } from "../usage/record"
import type { Foundation } from "./generation"

// A new app's foundation (themes, data model and seeds, shell), started while its plan card waits for approval
// (prebuildFoundation in generation.ts), so "Approve" finds it done or under way. Kept in memory: a restart only
// loses the head start. Its model calls are recorded under their own run id and moved to the build that uses them,
// so they are charged like any build; work for a plan that is never approved is not charged.

const KEEP_MS = 30 * 60_000

type Prebuild = { key: string; usageRunId: string; foundation: Foundation }
const kept = new Map<string, Prebuild>()

/** Everything a new app's foundation is built from: the plan, the design doc, the packages already added and the timezone its sample times are in. */
export const foundationKey = (plan: AppPlan, designDoc: string | null, packages: Record<string, string> | undefined, timeZone: string | undefined) =>
  createHash("sha1").update(JSON.stringify([plan, designDoc, packages ?? {}, timeZone ?? null])).digest("hex")

export const hasPrebuild = (projectId: string, key: string) => kept.get(projectId)?.key === key

/** Keeps the latest prebuild per project; an earlier one for another plan is dropped (its calls finish unbilled). */
export function keepPrebuild(projectId: string, prebuild: Prebuild): void {
  // Awaited only if the build takes it: until then a failure must not surface as an unhandled rejection.
  for (const part of Object.values(prebuild.foundation)) part.catch(() => {})
  kept.set(projectId, prebuild)
  setTimeout(() => {
    if (kept.get(projectId) === prebuild) kept.delete(projectId)
  }, KEEP_MS).unref()
}

/** The prebuild for exactly these inputs, handed over once. */
export function takePrebuild(projectId: string, key: string): Prebuild | undefined {
  const prebuild = kept.get(projectId)
  if (prebuild?.key !== key) return undefined
  kept.delete(projectId)
  return prebuild
}

/** Moves the prebuild's model calls onto the build run, which is charged for them as if it had made them. */
export async function adoptPrebuildUsage(usageRunId: string, runId: string): Promise<void> {
  await usageFlushed()
  await db.update(llmUsage).set({ runId }).where(eq(llmUsage.runId, usageRunId))
}
