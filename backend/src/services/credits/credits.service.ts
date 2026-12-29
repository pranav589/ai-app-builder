import { and, count, eq, isNull, notInArray, or, sql } from "drizzle-orm"

import { appAiAccess, creditLedger, db, imageJobs, llmUsage, projects, users } from "@/db"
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

/** Checks on a finished change: recorded as repairs so they are never billed, but they repaired nothing. */
const REVIEWER_AGENTS = ["Loss reviewer", "Reply checker", "Look reviewer", "Design reviewer"]

/** How many of a run's model calls were repairs of our own failed drafts, which the user is never charged for. */
export async function freeRepairCount(runId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(llmUsage).where(and(eq(llmUsage.runId, runId), eq(llmUsage.isRepair, true), notInArray(llmUsage.agent, REVIEWER_AGENTS)))
  return row?.n ?? 0
}

/**
 * Charges the user for a finished run: its model calls' cost times the margin, leaving out repairs and whatever the
 * run `waived` because it failed. An edit also doesn't pay for our own instructions having left the prompt cache, so its
 * price doesn't depend on how long ago the last one was; the ledger still records what the run cost us. Safe to call twice for one run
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
  const amount = creditsForCost(waived?.edited ? cost - waived.uncachedInr : cost)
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

/** A generated app's AI call the gateway didn't price is charged as this many credits, so it is never free. */
const UNPRICED_APP_AI_CALL = 1

/**
 * Adds one call of a generated app's Tendril AI to the app's spend for `day` and to its owner's bill: the call's cost
 * times the margin. A call costs a fraction of a credit, so it collects in the app's `owed` and the ledger takes whole
 * credits once there are some, in the same transaction. Returns the credits taken now.
 */
export async function chargeAppAi(projectId: string, userId: string, costInr: number | null, day: string): Promise<number> {
  const credits = costInr === null ? UNPRICED_APP_AI_CALL : costInr * MARGIN
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(appAiAccess)
      .set({
        owed: sql`${appAiAccess.owed} + ${credits}`,
        // Every right-hand side reads the row as it was, so a new day starts its count from this call.
        spentToday: sql`case when ${appAiAccess.day} = ${day} then ${appAiAccess.spentToday} else 0 end + ${credits}`,
        day,
        updatedAt: sql`now()`,
      })
      .where(eq(appAiAccess.projectId, projectId))
      .returning({ owed: appAiAccess.owed })
    const whole = Math.floor(row?.owed ?? 0)
    if (whole < 1) return 0
    await tx.update(appAiAccess).set({ owed: sql`${appAiAccess.owed} - ${whole}` }).where(eq(appAiAccess.projectId, projectId))
    await tx.insert(creditLedger).values({ userId, amount: -whole, kind: "app_ai", projectId })
    await tx.update(users).set({ credits: sql`${users.credits} - ${whole}` }).where(eq(users.id, userId))
    return whole
  })
}

/** What a user pays for one AI photo the gateway rendered: a flat price, whatever the gateway charged us for it. */
export const CREDITS_PER_IMAGE = 1

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** One ledger entry for `images` paid photos and the matching balance change. */
async function writeImagesCharge(tx: Tx, userId: string, images: number, costInr: number | null, projectId: string | null): Promise<number> {
  const amount = images * CREDITS_PER_IMAGE
  await tx.insert(creditLedger).values({ userId, amount: -amount, kind: "images", projectId, costInr })
  await tx.update(users).set({ credits: sql`${users.credits} - ${amount}` }).where(eq(users.id, userId))
  return amount
}

/** Charges a user for one paid AI image made in the editor. Returns the credits taken. */
export async function chargeImage(userId: string, costInr: number | null): Promise<number> {
  return db.transaction((tx) => writeImagesCharge(tx, userId, 1, costInr, null))
}

/**
 * Charges a project's owner for every delivered paid photo not charged yet, as one ledger entry (with what they cost
 * us). The photos are marked charged in the same transaction that takes the credits, so each is charged exactly once
 * whatever restarts in between. A project with no owner (an eval) has its photos marked but nobody charged. Returns
 * the credits taken.
 */
export async function chargeProjectPhotos(projectId: string): Promise<number> {
  const owner = await ownerOf(projectId)
  return db.transaction(async (tx) => {
    const photos = await tx
      .update(imageJobs)
      .set({ chargedAt: sql`now()` })
      .where(and(eq(imageJobs.projectId, projectId), eq(imageJobs.status, "done"), eq(imageJobs.paid, true), isNull(imageJobs.chargedAt)))
      .returning({ costInr: imageJobs.costInr })
    if (!photos.length || !owner) return 0
    const known = photos.filter((p) => p.costInr !== null)
    const costInr = known.length ? known.reduce((sum, p) => sum + p.costInr!, 0) : null
    return writeImagesCharge(tx, owner, photos.length, costInr, projectId)
  })
}

async function ownerOf(projectId: string): Promise<string | null> {
  const [row] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId)).limit(1)
  return row?.userId ?? null
}

/** Whether the user has any credits left: what a paid single action (an AI image in the editor) needs to start. */
export async function hasCredits(userId: string): Promise<boolean> {
  const [row] = await db.select({ credits: users.credits }).from(users).where(eq(users.id, userId)).limit(1)
  return (row?.credits ?? 0) > 0
}
