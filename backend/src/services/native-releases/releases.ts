// The life of a queued native package after the gate: approved (on its own, or by a person) -> building (a Tendril app
// build was started for it, at version `since`) -> released (that build is uploaded, so the catalog now has the package).

import fs from "node:fs"
import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm"
import { db, nativePackageRequests, projects, type NativePackageRequestRow } from "@/db"
import type { ReleasedPackages } from "@app/shared/app-project/native-catalog"
import { cacheDirOf } from "@/lib/packages/location"
import { saveMessage } from "@/lib/agent/history"
import { setReleasedPackages } from "./catalog"
import { installReleased, recordInstalled } from "./shared-deps"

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
    .set({ status: "building", since, buildStartedAt: new Date() })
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
  // Installed before the catalog names them, then recorded after: exports compare the install with the catalog, and mustn't see them apart.
  await installReleased(asReleased(rows)).catch((e) => console.error("installing released packages for phone previews failed", e))
  await refreshReleased()
  recordInstalled()
  // A package cached as store-only is classified again the next time a project needs it, now as covered by the Tendril app.
  for (const r of rows) fs.rmSync(cacheDirOf(r.name, r.version), { recursive: true, force: true })
  await Promise.all(rows.map(tellProjects))
}

/** Projects that use the package are told in their chat that it now runs on a phone. */
async function tellProjects({ name }: NativePackageRequestRow): Promise<void> {
  const using = await db.select({ id: projects.id }).from(projects).where(sql`${projects.previewScreens} -> 'packages' ? ${name}`)
  const text = `${name} now runs on your phone in the Tendril app. Tendril updates itself, so open the project again.`
  await Promise.all(using.map((p) => saveMessage(p.id, { sender: "assistant", kind: "standard", text }).catch((e) => console.warn("telling a project about a release failed", e))))
}

/** When the newest build was started, or null before any; one build a day is started from it. */
export async function lastBuildStartedAt(): Promise<Date | null> {
  const [row] = await db.select({ at: nativePackageRequests.buildStartedAt }).from(nativePackageRequests).where(isNotNull(nativePackageRequests.buildStartedAt)).orderBy(desc(nativePackageRequests.buildStartedAt)).limit(1)
  return row?.at ?? null
}

/** A build whose workflow never reported back (it died, or was cancelled) is given up on, so the next one can start. */
export async function failStaleBuilds(olderThanMs: number): Promise<number> {
  const stale = await db
    .select({ since: nativePackageRequests.since })
    .from(nativePackageRequests)
    .where(and(eq(nativePackageRequests.status, "building"), lt(nativePackageRequests.buildStartedAt, new Date(Date.now() - olderThanMs))))
  const versions = [...new Set(stale.flatMap((r) => (r.since ? [r.since] : [])))]
  for (const since of versions) await finishBuild(since, false)
  return versions.length
}
