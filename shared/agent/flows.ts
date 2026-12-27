import type { FlowStep, UserFlow } from "./types"

export const describeStep = (step: FlowStep): string =>
  "open" in step ? `open the "${step.open}" screen` : "tap" in step ? `tap "${step.tap}"` : "type" in step ? `type "${step.type}" into "${step.into}"` : "see" in step ? `see "${step.see}"` : `not see "${step.notSee}"`

export const describeFlow = (flow: UserFlow): string => `${flow.name}: ${flow.steps.map(describeStep).join(", then ")}`

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Seeing a label the flow tapped itself ("tap History, see History") proves nothing, so such a step is dropped. The
 * planner is told this, and still wrote it.
 */
export function withoutEchoes(steps: FlowStep[]): FlowStep[] {
  const tapped: string[] = []
  return steps.filter((step) => {
    if ("tap" in step) tapped.push(step.tap)
    return !("see" in step && tapped.some((t) => sameText(t, step.see)))
  })
}

/**
 * The texts a flow saved and should find again, longest first (numbers alone are too common to search for): what it
 * typed, when a tap (a Save or Add) comes after the last typing. Empty for a flow that saves nothing, such as a
 * search, for one that ends by removing what it made (it checks with notSee), for one that checks a refusal (a wrong
 * invite code, then "Code not found"), and for one that already proves it by opening a screen again and seeing the
 * text there.
 */
// What is typed into a search or filter field only looks things up; nothing of it is kept.
const LOOKUP_FIELD = /\b(search|find|filter|look ?up|query)\b/i
const REFUSAL = /\b(not found|invalid|incorrect|wrong|error|couldn'?t|can'?t|cannot|failed|try again|doesn'?t exist|no such)\b/i

export function savedTextsToFind(flow: UserFlow): string[] {
  const typedAt = flow.steps.flatMap((s, i) => ("type" in s && !LOOKUP_FIELD.test(s.into) ? [i] : []))
  const lastTyped = typedAt.at(-1)
  if (lastTyped === undefined || !flow.steps.slice(lastTyped).some((s) => "tap" in s) || flow.steps.slice(lastTyped).some((s) => "notSee" in s)) return []
  const typed = typedAt.map((i) => (flow.steps[i] as { type: string }).type.trim())
  const lastTap = flow.steps.length - 1 - [...flow.steps].reverse().findIndex((s) => "tap" in s)
  const after = flow.steps.slice(lastTap)
  if (after.some((s) => "see" in s && REFUSAL.test(s.see))) return []
  const reopened = after.findIndex((s) => "open" in s)
  const proven = reopened >= 0 && after.slice(reopened).some((s) => "see" in s && typed.some((t) => s.see.toLowerCase().includes(t.toLowerCase())))
  return proven ? [] : typed.filter((t) => t.length >= 3 && !/^[\d\s.,:]+$/.test(t)).sort((a, b) => b.length - a.length)
}
