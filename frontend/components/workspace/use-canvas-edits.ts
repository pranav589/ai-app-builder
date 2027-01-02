import * as React from "react"

import type { ElementEdit, HostMessage } from "@app/shared/preview/protocol"

/** One undoable change: what it writes, and the id the frame knows it by. */
export type EditStep = { id: string; edits: ElementEdit[] }

/** What a run of steps comes to: one edit per element, and one per rearranged container. */
export function mergeSteps(steps: EditStep[]): ElementEdit[] {
  const byElement = new Map<string, ElementEdit>()
  const byContainer = new Map<string, ElementEdit>()
  for (const edit of steps.flatMap((s) => s.edits)) {
    // Each rearrangement lists all the children, so the last one says it all.
    if (edit.children) {
      byContainer.set(edit.eid, { eid: edit.eid, children: edit.children })
      continue
    }
    // A duplicate starts out the way its original was by then.
    if (edit.copyOf) {
      const original = byElement.get(edit.copyOf)
      if (original) byElement.set(edit.eid, { ...original, eid: edit.eid })
      continue
    }
    const prev = byElement.get(edit.eid)
    // The first `from` is the text in the source; later ones are what the preview already shows.
    const from = prev?.from ?? edit.from
    const text = edit.text ?? prev?.text
    byElement.set(edit.eid, {
      eid: edit.eid,
      from,
      text: text === from ? undefined : text,
      style: edit.style || prev?.style ? { ...prev?.style, ...edit.style } : undefined,
      props: edit.props || prev?.props ? { ...prev?.props, ...edit.props } : undefined,
      imageSrc: edit.imageSrc ?? prev?.imageSrc,
    })
  }
  const changed = [...byElement.values()].filter((e) => e.text !== undefined || e.style || e.props || e.imageSrc !== undefined)
  const moved = [...byContainer.values()].filter(({ eid, children }) => children!.order.length !== children!.count || children!.order.some((r, i) => r.eid !== eid || r.index !== i))
  return [...changed, ...moved]
}

const SAME_CHANGE_MS = 1000

/**
 * The unsaved changes of the screen in Edit Mode, as steps to undo and redo.
 * The frame shows each one; they're saved together when Edit Mode closes.
 */
export function useCanvasEdits(send: (msg: HostMessage) => void) {
  const [{ steps, at }, setHistory] = React.useState<{ steps: EditStep[]; at: number }>({ steps: [], at: 0 })
  const latest = React.useRef({ steps, at })
  const update = React.useCallback((next: { steps: EditStep[]; at: number }) => {
    latest.current = next
    setHistory(next)
  }, [])

  const add = React.useCallback(
    (edits: ElementEdit[], id: string) => {
      const done = latest.current.steps.slice(0, latest.current.at)
      const last = done.at(-1)
      const next = last?.id === id ? [...done.slice(0, -1), { id, edits: [...last.edits, ...edits] }] : [...done, { id, edits }]
      update({ steps: next, at: next.length })
    },
    [update]
  )

  const panel = React.useRef({ what: "", id: "", time: 0, count: 0 })
  /** A change made in the panel. A run of changes to the same thing (a slider, typing) is one step. */
  const change = React.useCallback(
    (edit: ElementEdit) => {
      const p = panel.current
      const what = [edit.eid, edit.text !== undefined, edit.imageSrc !== undefined, ...Object.keys(edit.style ?? {}), ...Object.keys(edit.props ?? {})].join()
      const now = Date.now()
      const same = what === p.what && now - p.time < SAME_CHANGE_MS && latest.current.steps[latest.current.at - 1]?.id === p.id
      panel.current = same ? { ...p, time: now } : { what, id: `panel-${p.count + 1}`, time: now, count: p.count + 1 }
      send({ kind: "apply-edit", edit, step: panel.current.id })
      add([edit], panel.current.id)
    },
    [add, send]
  )

  const undo = React.useCallback(() => {
    const h = latest.current
    if (!h.at) return
    send({ kind: "undo", step: h.steps[h.at - 1].id })
    update({ ...h, at: h.at - 1 })
  }, [send, update])
  const redo = React.useCallback(() => {
    const h = latest.current
    if (h.at === h.steps.length) return
    send({ kind: "redo", step: h.steps[h.at].id })
    update({ ...h, at: h.at + 1 })
  }, [send, update])

  const clear = React.useCallback(() => update({ steps: [], at: 0 }), [update])
  /** The edits to save. They stay until `clear`, so a save that's refused loses nothing. */
  const pending = React.useCallback(() => mergeSteps(latest.current.steps.slice(0, latest.current.at)), [])
  const hasEdits = React.useCallback(() => latest.current.at > 0, [])

  return { add, change, undo, redo, pending, clear, hasEdits, canUndo: at > 0, canRedo: at < steps.length }
}
