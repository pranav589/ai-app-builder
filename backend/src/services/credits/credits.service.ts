import { and, count, eq, isNull, notInArray, or, sql } from "drizzle-orm"

import { creditLedger, db, llmUsage, projects, users } from "@/db"
import type { Waived } from "../usage/context"

/** What a user is charged is the gateway's cost times this, so it also pays for hosting, builds and the repairs we absorb (about 30% of a build's AI cost). */
const MARGIN = Number(process.env.CREDIT_MARGIN) || 4

/** One credit is worth about one rupee of what the user pays, so cost in INR times the margin is the credits. */
export function creditsForCost(costInr: number, margin = MARGIN): number {
  return costInr > 0 ? Math.max(1, Math.ceil(costInr * margin)) : 0
}

/**
 * The least balance a run may start with, by task. A build costs far more than a chat message or an edit, so it asks for
 * more; it stays below a typical 6-screen build (about 26) so a few planning messages can't lock a new user out of
 * their first build. The charge comes after the run, so a run may still end below zero.
 */
const MIN_TO_START: Record<"plan" | "backend" | "generate", number> = { plan: 3, backend: 3, generate: 15 }

/**
 * What the user is short by to start this kind of run, or null when they have enough. Runs already going in the
 * user's other projects haven't been charged yet, so each one's minimum is held back too: otherwise a balance that
 * covers one build could start several at once.
 */
export async function creditShortfall(userId: string, task: keyof typeof MIN_TO_START, running: (keyof typeof MIN_TO_START)[] = []): Promise<{ needed: number; balance: number } | null> {
  const [row] = await db.select({ credits: users.credits }).from(users).where(eq(users.id, userId)).limit(1)
  const balance = row?.credits ?? 0
  const needed = running.reduce((sum, t) => sum + MIN_TO_START[t], MIN_TO_START[task])
  return balance >= needed ? null : { needed, balance }
}

/** How many of a run's model calls were repairs of our own failed drafts, which the user is never charged for. */
export async function freeRepairCount(runId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(llmUsage).where(and(eq(llmUsage.runId, runId), eq(llmUsage.isRepair, true)))
  return row?.n ?? 0
}

/**
 * Charges the user for a finished run: its model calls' cost times the margin, leaving out repairs and whatever the
 * run `waived` because it failed. Safe to call twice for one run
 * (the ledger allows one charge per run). Returns the credits taken, 0 when there was nothing to charge.
 */
export async function chargeRun(runId: string, projectId: string, waived?: Waived): Promise<number> {
  if (waived?.all) return 0
  const failed = [...(waived?.screens ?? [])]
  const delivered = failed.length ? or(isNull(llmUsage.screenId), notInArray(llmUsage.screenId, failed)) : undefined
  const [[{ cost }], [project]] = await Promise.all([
    db.select({ cost: sql<number>`coalesce(sum(${llmUsage.costInr}), 0)::float8` }).from(llmUsage).where(and(eq(llmUsage.runId, runId), eq(llmUsage.isRepair, false), delivered)),
    db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId)).limit(1),
  ])
  const userId = project?.userId
  const amount = creditsForCost(cost)
  if (!userId || !amount) return 0

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(creditLedger)
      .values({ userId, amount: -amount, kind: "usage", runId, projectId, costInr: cost })
      .onConflictDoNothing()
      .returning({ id: creditLedger.id })
    if (!inserted.length) return 0
    await tx.update(users).set({ credits: sql`${users.credits} - ${amount}` }).where(eq(users.id, userId))
    return amount
  })
}
