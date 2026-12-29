import { randomBytes } from "node:crypto"
import { and, desc, eq, sql } from "drizzle-orm"

import { appSnapshots, db, projects } from "@/db"
import { projectFilesFromDoc, readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import { pruneProject } from "@app/shared/app-project/prune"
import { traceSpan } from "../tracing/context"

const newId = () => `snap-${Date.now()}-${randomBytes(4).toString("hex")}`

/** Snapshots kept per project; older ones are pruned on commit. */
const KEEP = 50

export type CommitOpts = {
  /** Who made the change: a user id, or null/omitted for the system. */
  author?: string | null
  intent: string
  runId?: string | null
}

/**
 * Writes a new version of the project's app document: inserts a snapshot,
 * advances projects.current_version, and writes preview_screens, all in one
 * statement. A legacy project (current_version still 0, but with an
 * existing doc) first gets that doc committed as version 1.
 */
export async function commitSnapshot(projectId: string, doc: AppDoc, opts: CommitOpts): Promise<{ version: number; doc: AppDoc }> {
  return traceSpan("db", "save version", async () => {
    // Every path that persists a new version (a build, an edit, a repair, a
    // restore) funnels through here, so this is the one place that needs to
    // drop package.json/app.json entries for capabilities nothing in the
    // project imports -- the code tab and every export read the same stored
    // doc, so there's nowhere else pruning could drift out of sync from.
    // The (possibly pruned) doc is handed back so a caller still streaming to
    // the client can re-emit its files -- the live code tab is built from that
    // stream, not a fresh read of this commit, so without this it would show
    // the pre-prune files until the project is reopened.
    if (doc.files) doc = { ...doc, files: pruneProject(doc.files, projectFilesFromDoc(doc), doc.packages) }
    const rows = await db.execute<{ version: number }>(commitStatement(projectId, doc, opts))
    if (!rows[0]) throw new Error("project not found")
    return { version: rows[0].version, doc }
  }, { intent: opts.intent })
}

/**
 * The whole commit as ONE statement, so the remote DB costs a single round
 * trip (a transaction around separate statements cost four or more) and the
 * 80 KB+ doc crosses the network once; a single statement is atomic by itself.
 * The version numbering mirrors what a legacy project needs: current_version 0
 * with an existing doc first commits that doc as version 1 (see `legacy`).
 * `for update` serializes concurrent commits, so each reads the version the
 * previous one wrote. Sub-statements of a WITH all see the same starting
 * snapshot, so the prune can't see the new row: it drops versions older than
 * the KEEP newest by number instead.
 */
function commitStatement(projectId: string, doc: AppDoc, opts: CommitOpts) {
  return sql`
    with old as (
      select id, user_id, current_version, preview_screens,
        current_version = 0 and jsonb_array_length(coalesce(preview_screens->'screens', '[]'::jsonb)) > 0 as legacy
      from ${projects} where id = ${projectId} for update
    ),
    initial as (
      insert into ${appSnapshots} (id, project_id, version, parent_version, doc, author, intent, run_id)
      select ${newId()}, id, 1, null, preview_screens, user_id, 'Initial version', null from old where legacy
    ),
    bumped as (
      update ${projects} p set
        current_version = case when o.legacy then 2 else o.current_version + 1 end,
        preview_screens = ${JSON.stringify(doc)}::jsonb,
        updated_at = now()
      from old o where p.id = o.id
      returning p.id, p.current_version as version, p.preview_screens as doc, o.user_id,
        case when o.legacy then 1 else nullif(o.current_version, 0) end as parent
    ),
    added as (
      insert into ${appSnapshots} (id, project_id, version, parent_version, doc, author, intent, run_id)
      select ${newId()}, id, version, parent, doc, coalesce(${opts.author ?? null}::text, user_id), ${opts.intent}, ${opts.runId ?? null}::text from bumped
    ),
    pruned as (
      delete from ${appSnapshots} s using bumped b
      where s.project_id = b.id and s.version <= b.version - ${KEEP}::int
    )
    select version from bumped`
}

export async function listSnapshots(projectId: string) {
  return db
    .select({ version: appSnapshots.version, intent: appSnapshots.intent, author: appSnapshots.author, createdAt: appSnapshots.createdAt })
    .from(appSnapshots)
    .where(eq(appSnapshots.projectId, projectId))
    .orderBy(desc(appSnapshots.version))
}

export async function getSnapshot(projectId: string, version: number) {
  const [row] = await db
    .select()
    .from(appSnapshots)
    .where(and(eq(appSnapshots.projectId, projectId), eq(appSnapshots.version, version)))
    .limit(1)
  return row ?? null
}

/** Copies an older version's doc back onto the head, as a new version on top (history is never rewritten). */
export async function restoreSnapshot(projectId: string, version: number, opts: { author?: string | null } = {}) {
  const snap = await getSnapshot(projectId, version)
  if (!snap) return null
  const doc = readAppDoc(snap.doc)
  return commitSnapshot(projectId, doc, { author: opts.author, intent: `Restored version ${version}` })
}
