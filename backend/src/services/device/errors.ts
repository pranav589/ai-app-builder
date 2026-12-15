import { createHash } from "node:crypto"
import { and, desc, eq, isNull, notInArray, sql } from "drizzle-orm"

import { db, deviceErrors, projects } from "@/db"
import type { DeviceErrorEntry } from "@app/shared/api-types"
import { describeDevice, type DeviceInfo } from "@app/shared/preview/device-info"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { overLimit } from "../app-backend/rate-limit"
import { locateErrorFile } from "./locate-error"

/** Distinct errors kept per project; the least recently seen go first. */
const MAX_ERRORS_PER_PROJECT = 50
const MESSAGE_MAX = 500
const STACK_MAX = 4000
// A phone dedupes and caps what it sends, so this is only a brake on someone calling the route directly.
const REPORTS_PER_MINUTE = 60
/** After this many tries at one error the model is not called again; the person is told what was tried. */
export const MAX_FIX_ATTEMPTS = 2

export type DeviceErrorReport = { message: string; stack: string | null; source: "global" | "react" | "promise"; fatal: boolean; platform: "ios" | "android" | null; device: DeviceInfo | null }

const finite = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null)
const short = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null)

/** The phone's description of itself, or null when it sent none or nonsense: a report without it is still a report. */
export function parseDevice(raw: unknown): DeviceInfo | null {
  if (!raw || typeof raw !== "object") return null
  const d = raw as Record<string, unknown>
  const width = finite(d.width, 1, 10_000)
  const height = finite(d.height, 1, 10_000)
  const fontScale = finite(d.fontScale, 0.1, 10)
  if (width === null || height === null || fontScale === null) return null
  return { width: Math.round(width), height: Math.round(height), fontScale: Math.round(fontScale * 100) / 100, osVersion: short(d.osVersion), model: short(d.model) }
}

/** The report as stored, or null when it isn't one. Everything is the phone's word, so it is trimmed and typed here. */
export function parseReport(body: unknown): DeviceErrorReport | null {
  if (!body || typeof body !== "object") return null
  const b = body as Record<string, unknown>
  const message = typeof b.message === "string" ? b.message.trim().slice(0, MESSAGE_MAX) : ""
  if (!message) return null
  return {
    message,
    stack: typeof b.stack === "string" && b.stack ? b.stack.slice(0, STACK_MAX) : null,
    source: b.source === "react" || b.source === "promise" ? b.source : "global",
    fatal: b.fatal === true,
    platform: b.platform === "ios" || b.platform === "android" ? b.platform : null,
    device: parseDevice(b.device),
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
    .values({ projectId, signature: signatureOf(report.message, report.stack), message: report.message, stack: report.stack, source: report.source, fatal: report.fatal, platform: report.platform, device: report.device })
    .onConflictDoUpdate({
      target: [deviceErrors.projectId, deviceErrors.signature],
      set: { count: sql`${deviceErrors.count} + 1`, lastSeenAt: sql`now()`, fixedAt: null, fatal: sql`${deviceErrors.fatal} or excluded.fatal`, stack: sql`coalesce(excluded.stack, ${deviceErrors.stack})`, device: sql`coalesce(excluded.device, ${deviceErrors.device})` },
    })
    .returning({ count: deviceErrors.count })
  if (row.count === 1) {
    const keep = db.select({ id: deviceErrors.id }).from(deviceErrors).where(eq(deviceErrors.projectId, projectId)).orderBy(desc(deviceErrors.lastSeenAt)).limit(MAX_ERRORS_PER_PROJECT)
    await db.delete(deviceErrors).where(and(eq(deviceErrors.projectId, projectId), notInArray(deviceErrors.id, keep)))
  }
  return true
}

export async function listDeviceErrors(projectId: string): Promise<DeviceErrorEntry[]> {
  const rows = await db.select().from(deviceErrors).where(and(eq(deviceErrors.projectId, projectId), isNull(deviceErrors.fixedAt))).orderBy(desc(deviceErrors.lastSeenAt))
  return rows.map((r) => ({
    id: r.id,
    message: r.message,
    stack: r.stack,
    source: r.source === "react" || r.source === "promise" ? r.source : "global",
    fatal: r.fatal,
    platform: r.platform === "ios" || r.platform === "android" ? r.platform : null,
    device: parseDevice(r.device),
    count: r.count,
    fixAttempts: r.fixAttempts,
    fixNote: r.fixNote,
    firstSeenAt: r.firstSeenAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
  }))
}

/** Clears the list, or just one error. */
export async function clearDeviceErrors(projectId: string, id?: number): Promise<void> {
  await db.delete(deviceErrors).where(and(eq(deviceErrors.projectId, projectId), id ? eq(deviceErrors.id, id) : undefined))
}

/** What "Fix this error" needs for one of the project's errors: its message, the file it most likely came from, and the tries so far. */
export async function getDeviceErrorFix(userId: string, projectId: string, id: number) {
  const [row] = await db
    .select({ message: deviceErrors.message, stack: deviceErrors.stack, platform: deviceErrors.platform, device: deviceErrors.device, attempts: deviceErrors.fixAttempts, note: deviceErrors.fixNote, previewScreens: projects.previewScreens })
    .from(deviceErrors)
    .innerJoin(projects, eq(projects.id, deviceErrors.projectId))
    .where(and(eq(deviceErrors.id, id), eq(deviceErrors.projectId, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!row) return null
  const doc = readAppDoc(row.previewScreens)
  const files: Record<string, string> = { ...doc.files }
  for (const s of doc.screens) if (s.path && s.code) files[s.path] = s.code
  const device = parseDevice(row.device)
  const seenOn = device ? describeDevice(row.platform === "ios" || row.platform === "android" ? row.platform : null, device) : null
  return { message: row.message, seenOn, attempts: row.attempts, note: row.note, path: locateErrorFile(files, row.message, row.stack) }
}

export async function countFixAttempt(id: number): Promise<void> {
  await db.update(deviceErrors).set({ fixAttempts: sql`${deviceErrors.fixAttempts} + 1` }).where(eq(deviceErrors.id, id))
}

/** For a try that never started because the agent was busy. */
export async function uncountFixAttempt(id: number): Promise<void> {
  await db.update(deviceErrors).set({ fixAttempts: sql`greatest(${deviceErrors.fixAttempts} - 1, 0)` }).where(eq(deviceErrors.id, id))
}

export async function noteFix(id: number, note: string): Promise<void> {
  await db.update(deviceErrors).set({ fixNote: note }).where(eq(deviceErrors.id, id))
}

/** A fix changed the code: the error leaves the list, and comes back (with its attempts counted) only if the phone reports it again. */
export async function markFixed(id: number, note: string): Promise<void> {
  await db.update(deviceErrors).set({ fixNote: note, fixedAt: sql`now()` }).where(eq(deviceErrors.id, id))
}
