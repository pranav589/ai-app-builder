import { and, desc, eq, lt } from "drizzle-orm"

import { creditLedger, db, projects } from "@/db"
import type { CreditLedgerPage } from "@app/shared/api-types"

const MAX_PAGE = 50

/** A user's credit history, newest first, paged by ledger id (ids only grow, so new rows never shift a page). */
export async function listLedger(userId: string, opts: { before?: number; limit?: number } = {}): Promise<CreditLedgerPage> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), MAX_PAGE)
  const rows = await db
    .select({
      id: creditLedger.id,
      kind: creditLedger.kind,
      amount: creditLedger.amount,
      projectId: creditLedger.projectId,
      projectName: projects.name,
      createdAt: creditLedger.createdAt,
    })
    .from(creditLedger)
    .leftJoin(projects, eq(projects.id, creditLedger.projectId))
    .where(and(eq(creditLedger.userId, userId), opts.before ? lt(creditLedger.id, opts.before) : undefined))
    .orderBy(desc(creditLedger.id))
    .limit(limit + 1)

  const page = rows.slice(0, limit).map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }))
  return { entries: page, nextCursor: rows.length > limit ? page[page.length - 1].id : null }
}
