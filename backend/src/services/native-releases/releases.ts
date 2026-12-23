// The life of a queued native package after the gate: approved (on its own, or by a person) -> building (a Tendril app
// build was started for it, at version `since`) -> released (that build is uploaded, so the catalog now has the package).

import fs from "node:fs"
import { and, asc, eq, inArray } from "drizzle-orm"
import { db, nativePackageRequests, type NativePackageRequestRow } from "@/db"
import type { ReleasedPackages } from "@app/shared/app-project/native-catalog"
import { cacheDirOf } from "@/lib/packages/location"
import { setReleasedPackages } from "./catalog"

const asReleased = (rows: NativePackageRequestRow[]): ReleasedPackages =>
  Object.fromEntries(rows.flatMap((r) => (r.since ? [[r.name, { version: r.version, since: r.since }]] : [])))

const byStatus = (status: string) => db.select().from(nativePackageRequests).where(eq(nativePackageRequests.status, status))

/** Loads the released packages into the in-memory catalog; run at start and after a release. */
export async function refreshReleased(): Promise<ReleasedPackages> {
  const released = asReleased(await byStatus("released"))
  setReleasedPackages(released)
  return released
}

export const listRequests = () => db.select().from(nativePackageRequests).orderBy(asc(nativePackageRequests.firstRequestedAt))

/** A person's decision on a package that waited, or changed their mind about one. A package already in a build stays as it is. */
export async function decide(name: string, decision: "approved" | "rejected"): Promise<boolean> {
  const rows = await db
    .update(nativePackageRequests)
    .set({ status: decision })
    .where(and(eq(nativePackageRequests.name, name), inArray(nativePackageRequests.status, ["pending", "approved", "rejected"])))
    .returning({ name: nativePackageRequests.name })
  return rows.length > 0
}

export type ReleaseBuild = { since: number; packages: ReleasedPackages }

/**
 * Takes every approved package into one build, which becomes Tendril app `since`. The build holds every package released
 * before as well: a new app replaces the old one, so it has to carry them all. Null when nothing is approved or a build is
 * already running.
 */
export async function startBuild(since: number): Promise<ReleaseBuild | null> {
  if ((await byStatus("building")).length) return null
  const approved = await byStatus("approved")
  if (!approved.length) return null
  await db
    .update(nativePackageRequests)
    .set({ status: "building", since })
    .where(inArray(nativePackageRequests.name, approved.map((r) => r.name)))
  const released = await refreshReleased()
  return { since, packages: { ...released, ...asReleased(approved.map((r) => ({ ...r, since }))) } }
}

/** The build's outcome. A failure puts its packages back to approved for the next build; a success makes them part of the catalog. */
export async function finishBuild(since: number, ok: boolean): Promise<void> {
  const building = and(eq(nativePackageRequests.status, "building"), eq(nativePackageRequests.since, since))
  if (!ok) {
    await db.update(nativePackageRequests).set({ status: "approved", since: null }).where(building)
    return
  }
  const rows = await db.update(nativePackageRequests).set({ status: "released", releasedAt: new Date() }).where(building).returning()
  await refreshReleased()
  // A package cached as store-only is classified again the next time a project needs it, now as covered by the Tendril app.
  for (const r of rows) fs.rmSync(cacheDirOf(r.name, r.version), { recursive: true, force: true })
}
