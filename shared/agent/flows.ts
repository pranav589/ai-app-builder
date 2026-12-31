import type { FlowStep, PlannedStep, UserFlow } from "./types"

export const describeStep = (step: FlowStep): string => {
  if ("open" in step) return `open the "${step.open}" screen`
  if ("press" in step) return `press "${step.press}" on "${step.on}"`
  if ("enter" in step) return `enter "${step.enter}" into "${step.field}" on "${step.on}"`
  if ("expect" in step) return step.expect === "screen" ? "the screen changes" : step.field ? `the app saves what was entered into "${step.field}"` : "the app's saved data changes"
  if ("tap" in step) return `tap "${step.tap}"`
  if ("type" in step) return `type "${step.type}" into "${step.into}"`
  return "see" in step ? `see "${step.see}"` : `not see "${step.notSee}"`
}

export const describeFlow = (flow: UserFlow): string => `${flow.name}: ${flow.steps.map(describeStep).join(", then ")}`

export const isPlannedStep = (step: FlowStep): step is PlannedStep => "open" in step || "press" in step || "enter" in step || "expect" in step

/**
 * A flow whose controls are named by testID and whose result is the app's own data. Plans made before that name labels
 * and sentences the planner made up, so a failure of theirs may only mean the wording differs.
 */
export const isPlannedFlow = (flow: UserFlow): boolean => flow.steps.every(isPlannedStep)

/** A control a flow uses on a screen: the testID the screen must give it. */
export type FlowControl = { id: string; kind: "press" | "enter"; screen: string }

export function flowControls(flows: UserFlow[] | undefined): FlowControl[] {
  const out = new Map<string, FlowControl>()
  for (const step of (flows ?? []).flatMap((f) => f.steps)) {
    const control: FlowControl | null = "press" in step ? { id: step.press, kind: "press", screen: step.on } : "enter" in step ? { id: step.field, kind: "enter", screen: step.on } : null
    if (control) out.set(`${control.screen}/${control.id}`, control)
  }
  return [...out.values()]
}

/** Whether code gives something this testID, as a prop or as a key of an object prop (Screen's fab). */
export const namesControl = (code: string, id: string): boolean => new RegExp(`\\btestID\\s*(?:=\\s*\\{?|:)\\s*["'\`]${id.replace(/[^\w-]/g, "")}["'\`]`).test(code)
