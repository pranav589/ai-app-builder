import { createHash } from "node:crypto"
import { and, desc, eq, notInArray, sql } from "drizzle-orm"

import { db, deviceErrors, projects } from "@/db"
import type { DeviceErrorEntry } from "@app/shared/api-types"
import { overLimit } from "../app-backend/rate-limit"

/** Distinct errors kept per project; the least recently seen go first. */
const MAX_ERRORS_PER_PROJECT = 50
const MESSAGE_MAX = 500
const STACK_MAX = 4000
// A phone dedupes and caps what it sends, so this is only a brake on someone calling the route directly.
const REPORTS_PER_MINUTE = 60

export type DeviceErrorReport = { message: string; stack: string | null; source: "global" | "react"; fatal: boolean; platform: "ios" | "android" | null }

/** The report as stored, or null when it isn't one. Everything is the phone's word, so it is trimmed and typed here. */
export function parseReport(body: unknown): DeviceErrorReport | null {
  if (!body || typeof body !== "object") return null
  const b = body as Record<string, unknown>
  const message = typeof b.message === "string" ? b.message.trim().slice(0, MESSAGE_MAX) : ""
  if (!message) return null
  return {
    message,
    stack: typeof b.stack === "string" && b.stack ? b.stack.slice(0, STACK_MAX) : null,
    source: b.source === "react" ? "react" : "global",
    fatal: b.fatal === true,
    platform: b.platform === "ios" || b.platform === "android" ? b.platform : null,
  }
}

/**
 * What makes two reports the same error: the message and the function it was thrown in. Line and column numbers
 * are left out because every edit moves them, which would make one bug look like a new one after each fix attempt.
 */
export function signatureOf(message: string, stack: string | null): string {
  const frame = stack?.match(/\bat\s+(?!node_modules)([^\s(]+)/)?.[1] ?? ""
  return createHash("sha1").update(`${message}\n${frame}`).digest("hex").slice(0, 16)
}

/** Stores a report from a phone: false when the project doesn't exist or the sender is over its limit. */
export async function recordDeviceError(projectId: string, report: DeviceErrorReport): Promise<boolean> {
  if (overLimit(`device-errors:${projectId}`, REPORTS_PER_MINUTE, 60_000)) return false
  const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return false

  const [row] = await db
    .insert(deviceErrors)
    .values({ projectId, signature: signatureOf(report.message, report.stack), message: report.message, stack: report.stack, source: report.source, fatal: report.fatal, platform: report.platform })
    .onConflictDoUpdate({
      target: [deviceErrors.projectId, deviceErrors.signature],
      set: { count: sql`${deviceErrors.count} + 1`, lastSeenAt: sql`now()`, fatal: sql`${deviceErrors.fatal} or excluded.fatal`, stack: sql`coalesce(excluded.stack, ${deviceErrors.stack})` },
    })
    .returning({ count: deviceErrors.count })
  if (row.count === 1) {
    const keep = db.select({ id: deviceErrors.id }).from(deviceErrors).where(eq(deviceErrors.projectId, projectId)).orderBy(desc(deviceErrors.lastSeenAt)).limit(MAX_ERRORS_PER_PROJECT)
    await db.delete(deviceErrors).where(and(eq(deviceErrors.projectId, projectId), notInArray(deviceErrors.id, keep)))
  }
  return true
}

export async function listDeviceErrors(projectId: string): Promise<DeviceErrorEntry[]> {
  const rows = await db.select().from(deviceErrors).where(eq(deviceErrors.projectId, projectId)).orderBy(desc(deviceErrors.lastSeenAt))
  return rows.map((r) => ({
    id: r.id,
    message: r.message,
    stack: r.stack,
    source: r.source === "react" ? "react" : "global",
    fatal: r.fatal,
    platform: r.platform === "ios" || r.platform === "android" ? r.platform : null,
    count: r.count,
    firstSeenAt: r.firstSeenAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
  }))
}

/** Clears the list, or just one error. */
export async function clearDeviceErrors(projectId: string, id?: number): Promise<void> {
  await db.delete(deviceErrors).where(and(eq(deviceErrors.projectId, projectId), id ? eq(deviceErrors.id, id) : undefined))
}
