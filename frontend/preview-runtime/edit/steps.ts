// What each undoable step changed on screen. The host decides which step to
// undo (it also holds the edits to save); this puts the screen back.

type Change = { undo: () => void; redo: () => void }

let steps = new Map<string, Map<string, Change>>()
let count = 0
export const newStep = () => `frame-${++count}`

const ids = new WeakMap<Node, number>()
let nodes = 0
export function idOf(n: Node): number {
  if (!ids.has(n)) ids.set(n, ++nodes)
  return ids.get(n)!
}

/** Notes a change as part of a step. A later change to the same thing in the same step replaces it, but undoing still goes back to before the first. */
export function record(step: string, key: string, undo: () => void, redo: () => void) {
  const changes = steps.get(step) ?? new Map<string, Change>()
  steps.set(step, changes)
  changes.set(key, { undo: changes.get(key)?.undo ?? undo, redo })
}

export const undoStep = (step: string) => [...(steps.get(step)?.values() ?? [])].reverse().forEach((c) => c.undo())
export const redoStep = (step: string) => steps.get(step)?.forEach((c) => c.redo())
export function dropStep(step: string) {
  undoStep(step)
  steps.delete(step)
}
export const forgetSteps = () => {
  steps = new Map()
}
