import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { ensureManifest } from "@app/shared/manifest/migrate"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { verifyHandEdit, type Verdict } from "@/lib/verify/pipeline"
import { docFromWorkspace, workspaceFromDoc } from "@/lib/verify/workspace"
import { commitSnapshot } from "@/lib/versions/store"
import { placeEdits, type CanvasEditFailure } from "./canvas-source"
import { latestPlan, loadProject } from "./history"
import { withCurrentPlatform } from "./verify-glue"

export type CanvasEditResult =
  | { files: Record<string, string>; version?: number; failed: CanvasEditFailure[]; moved?: Record<string, string>; extraFiles?: Record<string, string> }
  | { error: string; failed: CanvasEditFailure[]; extraFiles?: Record<string, string> }

/** Why the checks refused it, for the person who made the edits: what the gates say is written for the AI that repairs code. */
function reasonFor({ failedAt }: Verdict): string {
  if (failedAt === "render") return "The screen stops working with one of these changes. Undo the last one, then press Done again."
  return "One of these changes doesn't work in the app's code. Undo the last one, then press Done again."
}

/**
 * Tap-to-select text/style/image edits from the canvas inspector (Phase 8,
 * item 3), saved together when the user clicks Done, with no model call. An
 * AST codemod (canvas-source.ts) rewrites the JSX element at each
 * edit's eid ("file:line:Tag"); edits it can't place are reported in
 * `failed` and skipped. Everything it could place goes through the same
 * safety gates an AI edit does (parse/policy/tsc/render; not the ones about design, which are the person's choice here) once, as one change and
 * one version: either all of it is kept or none of it.
 */
export async function applyCanvasEdits(projectId: string, edits: ElementEdit[], signal?: AbortSignal): Promise<CanvasEditResult> {
  const project = await loadProject(projectId)
  const doc = readAppDoc(project.previewScreens)
  const manifest = ensureManifest(doc, await latestPlan(projectId))
  if (!manifest) return { error: "This project isn't built yet.", failed: [] }
  // Platform files are resynced here too (see withCurrentPlatform), and the
  // ones that changed are reported back as `extraFiles` (even when the edits
  // fail) so the running preview picks them up right away: an eid pointing
  // inside kit/index.tsx, from a stale copy that didn't forward data-eid to
  // its own elements, is exactly the bug this resync fixes for the *next* tap.
  const stored = workspaceFromDoc({ ...doc, manifest })
  const ws = withCurrentPlatform(stored)
  const updates = Object.fromEntries(Object.entries(ws.files).filter(([p, code]) => stored.files[p] !== code))
  const extraFiles = Object.keys(updates).length ? updates : undefined

  const { changed, moved, failed } = placeEdits(ws.files, edits)

  const paths = Object.keys(changed).filter((p) => changed[p] !== ws.files[p])
  // Changes that came back to where they started, such as something moved and then put back.
  if (!paths.length && !failed.length) return { files: {}, failed, extraFiles }
  if (!paths.length) return { error: failed[0].error, failed, extraFiles }
  // The browser went away mid-save: nothing is kept for it.
  const cancelled = { error: "Cancelled.", failed }
  if (signal?.aborted) return cancelled

  const verdict = await verifyHandEdit(
    ws,
    { intent: "Inline edit", manifestPatch: [], files: paths.map((path) => ({ path, op: "write", content: changed[path] })) },
    projectId
  )
  if (signal?.aborted) return cancelled
  if (!verdict.ok) return { error: reasonFor(verdict), failed, extraFiles }

  const updatedDoc = docFromWorkspace(doc, verdict.ws!)
  const { version } = await commitSnapshot(projectId, updatedDoc, { author: project.userId, intent: "Inline edit" })
  const files: Record<string, string> = {}
  for (const path of paths) {
    const code = updatedDoc.screens.find((s) => s.path === path)?.code ?? updatedDoc.files?.[path]
    if (code !== undefined) files[path] = code
  }
  return { files, version, failed, moved: Object.keys(moved).length ? moved : undefined, extraFiles }
}
