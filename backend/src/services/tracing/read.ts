// What the admin pages read back from the traces.

import { promisify } from "node:util"
import { gunzip } from "node:zlib"
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm"

import { agentSpans, db, projects, traceBlobs, users, type AgentSpanRow } from "@/db"
import { queueStats } from "./queue"
import type { TraceSession, TraceSessionDetail, TraceSpan, TraceSpanDetail, TraceStats } from "@app/shared/trace-types"

export const SESSIONS_PER_PAGE = 30
const TURNS_SHOWN = 50

const decompress = promisify(gunzip)

const totals = {
  calls: sql<number>`count(*) filter (where ${agentSpans.kind} = 'llm')::int`,
  inputTokens: sql<number>`coalesce(sum(${agentSpans.inputTokens}), 0)::float8`,
  outputTokens: sql<number>`coalesce(sum(${agentSpans.outputTokens}), 0)::float8`,
  cachedTokens: sql<number>`coalesce(sum(${agentSpans.cachedTokens}), 0)::float8`,
  costInr: sql<number>`coalesce(sum(${agentSpans.costInr}), 0)::float8`,
}

/** Projects with traces, latest first. `search` matches the project's name or id, or its owner's email. */
export async function listSessions(search: string, page: number): Promise<{ sessions: TraceSession[]; hasMore: boolean }> {
  const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`
  const rows = await db
    .select({
      projectId: agentSpans.projectId,
      projectName: projects.name,
      ownerEmail: users.email,
      turns: sql<number>`count(distinct ${agentSpans.turnId})::int`,
      // Whole turns that failed: a check that failed and was then repaired is normal work.
      errors: sql<number>`count(*) filter (where ${agentSpans.status} = 'error' and ${agentSpans.parentId} is null)::int`,
      lastAt: sql<string>`max(${agentSpans.startedAt})`,
      ...totals,
    })
    .from(agentSpans)
    .leftJoin(projects, eq(projects.id, agentSpans.projectId))
    .leftJoin(users, eq(users.id, projects.userId))
    .where(search ? sql`(${projects.name} ilike ${like} or ${users.email} ilike ${like} or ${agentSpans.projectId} ilike ${like})` : undefined)
    .groupBy(agentSpans.projectId, projects.name, users.email)
    .orderBy(sql`max(${agentSpans.startedAt}) desc`)
    .limit(SESSIONS_PER_PAGE + 1)
    .offset((page - 1) * SESSIONS_PER_PAGE)
  return { sessions: rows.slice(0, SESSIONS_PER_PAGE).map((r) => ({ ...r, lastAt: new Date(r.lastAt).toISOString() })), hasMore: rows.length > SESSIONS_PER_PAGE }
}

function toSpan(row: AgentSpanRow): TraceSpan {
  const { projectId: _projectId, content: _content, attrs, startedAt, ...rest } = row
  return { ...rest, startedAt: startedAt.toISOString(), preview: typeof attrs?.preview === "string" ? attrs.preview : null }
}

export async function sessionDetail(projectId: string): Promise<TraceSessionDetail | null> {
  const turns = await db
    .select({ turnId: agentSpans.turnId })
    .from(agentSpans)
    .where(eq(agentSpans.projectId, projectId))
    .groupBy(agentSpans.turnId)
    .orderBy(desc(sql`min(${agentSpans.startedAt})`))
    .limit(TURNS_SHOWN + 1)
  if (!turns.length) return null
  const shown = turns.slice(0, TURNS_SHOWN).map((t) => t.turnId)
  const [rows, [project]] = await Promise.all([
    db.select().from(agentSpans).where(and(eq(agentSpans.projectId, projectId), inArray(agentSpans.turnId, shown))).orderBy(asc(agentSpans.startedAt)),
    db.select({ name: projects.name, email: users.email }).from(projects).leftJoin(users, eq(users.id, projects.userId)).where(eq(projects.id, projectId)).limit(1),
  ])
  return { projectId, projectName: project?.name ?? null, ownerEmail: project?.email ?? null, spans: rows.map(toSpan), truncated: turns.length > TURNS_SHOWN }
}

export async function spanDetail(id: string): Promise<TraceSpanDetail | null> {
  const [row] = await db.select().from(agentSpans).where(eq(agentSpans.id, id)).limit(1)
  if (!row) return null
  const refs = row.content ?? {}
  const hashes = [...(refs.input ?? []), refs.tools, refs.output].filter((h): h is string => !!h)
  const blobs = hashes.length ? await db.select().from(traceBlobs).where(inArray(traceBlobs.hash, hashes)) : []
  const texts = new Map(await Promise.all(blobs.map(async (b) => [b.hash, (await decompress(b.data)).toString("utf8")] as const)))
  const text = (hash: string | undefined) => (hash ? (texts.get(hash) ?? null) : null)
  return {
    span: toSpan(row),
    attrs: row.attrs ?? {},
    input: (refs.input ?? []).flatMap((h) => text(h) ?? []),
    tools: text(refs.tools),
    output: text(refs.output),
  }
}

/** Model calls of the last `days`, by agent and model, the most expensive first. */
export async function traceStats(days: number): Promise<TraceStats> {
  const percentile = (p: number) => sql<number>`coalesce(percentile_cont(${sql.raw(String(p))}) within group (order by ${agentSpans.durationMs}), 0)::int`
  const rows = await db
    .select({
      agent: agentSpans.name,
      model: agentSpans.model,
      failures: sql<number>`count(*) filter (where ${agentSpans.status} = 'error')::int`,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      ...totals,
    })
    .from(agentSpans)
    .where(and(eq(agentSpans.kind, "llm"), sql`${agentSpans.startedAt} > now() - make_interval(days => ${days})`))
    .groupBy(agentSpans.name, agentSpans.model)
    .orderBy(desc(totals.costInr), desc(totals.calls))
  return { days, rows, queue: queueStats() }
}
