// Writes a batch of canvas edits into the app's source files.

import { splitEid } from "@app/shared/preview/eid"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { isAppOwned } from "@app/shared/verify/ownership"
import { applyElementEdit, parseEid } from "@/lib/verify/codemod"
import { applyStructureEdits, type StructureEdit } from "@/lib/verify/codemod-structure"

/** An edit the codemod couldn't place, with why. The rest of the batch is still saved. */
export type CanvasEditFailure = { eid: string; error: string }

/** The files that changed, and where the elements whose id changed are now. */
export function placeEdits(files: Record<string, string>, edits: ElementEdit[]): { changed: Record<string, string>; moved: Record<string, string>; failed: CanvasEditFailure[] } {
  const changed: Record<string, string> = {}
  const failed: CanvasEditFailure[] = []
  const structure = new Map<string, StructureEdit[]>()
  const elementEdits: { edit: ElementEdit; file: string }[] = []
  for (const edit of edits) {
    const fail = (error: string) => failed.push({ eid: edit.eid, error })
    const target = parseEid(splitEid(edit.eid).source)
    if (!target) {
      fail("Couldn't place that element in the source.")
      continue
    }
    // Shared code (the kit, the theme, compiler-written layouts): an edit there
    // would change every screen using it, not the element that was tapped.
    if (!isAppOwned(target.file)) {
      fail("That part is shared by the whole app, so it can't be edited here. Ask in chat instead.")
      continue
    }
    if (files[target.file] === undefined) {
      fail("That file isn't part of the project anymore.")
      continue
    }
    if (edit.children) {
      structure.set(target.file, [...(structure.get(target.file) ?? []), { eid: edit.eid, children: edit.children }])
    } else elementEdits.push({ edit, file: target.file })
  }

  // First what moves and what's duplicated, all of a file's together: only then
  // is there a copy for the edits made to it. They change lines, so every other
  // edit looks up where its element went.
  const moved: Record<string, string> = {}
  const where = new Map<string, (eid: string) => string[]>()
  for (const [file, moves] of structure) {
    const result = applyStructureEdits(files[file], moves)
    if ("error" in result) {
      failed.push({ eid: moves[0].eid, error: result.error })
      continue
    }
    changed[file] = result.code
    Object.assign(moved, result.moved)
    where.set(file, result.where)
  }

  // These apply one after another and never add or remove lines, so the later ones still find their elements.
  for (const { edit, file } of elementEdits) {
    const locate = where.get(file)
    // A copy that couldn't be made: that's reported already.
    if (!locate && splitEid(edit.eid).copy) continue
    const eids = locate ? locate(edit.eid) : [edit.eid]
    // Changed, then deleted.
    if (!eids.length) continue
    const code = changed[file] ?? files[file]
    const results = eids.map((eid) => applyElementEdit(code, parseEid(eid)!, { props: edit.props, text: edit.text, from: edit.from, style: edit.style, imageSrc: edit.imageSrc }))
    const placed = results.filter((r) => "code" in r)
    if (placed.length === 1) changed[file] = placed[0].code
    else failed.push({ eid: edit.eid, error: results.find((r) => "error" in r)?.error ?? "Several elements share that line in the code, so this one can't be edited here. Ask in chat instead." })
  }

  return { changed, moved, failed }
}
