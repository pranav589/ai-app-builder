// The queue of native packages people asked for that no Tendril app carries. Asking for one that is already queued just
// counts the request; a new one is checked against the gate, and either approved to go into the next build or left
// waiting for a person (reasons says why).

import { eq, sql } from "drizzle-orm"
import { db, nativePackageRequests } from "@/db"
import { gateReasons } from "@app/shared/app-project/native-gate"
import { packageFacts } from "./facts"

/** Never throws: a failed lookup must not break the chat that asked for the package. */
export async function queueNativePackage(name: string, version: string): Promise<void> {
  try {
    const [row] = await db.select().from(nativePackageRequests).where(eq(nativePackageRequests.name, name))
    if (row) {
      await db
        .update(nativePackageRequests)
        .set({ requestCount: sql`${nativePackageRequests.requestCount} + 1`, lastRequestedAt: new Date() })
        .where(eq(nativePackageRequests.name, name))
      return
    }
    // Facts that can't be fetched leave it for a person, who sees why.
    const reasons = await packageFacts(name, version).then((facts) => gateReasons(facts), (e) => [`could not check it: ${e instanceof Error ? e.message : e}`])
    await db
      .insert(nativePackageRequests)
      .values({ name, version, reasons, status: reasons.length ? "pending" : "approved" })
      .onConflictDoNothing()
  } catch (e) {
    console.warn("Failed to queue native package:", e instanceof Error ? e.message : e)
  }
}
