import type { FlowStep, UserFlow } from "./types"

export const describeStep = (step: FlowStep): string =>
  "open" in step ? `open the "${step.open}" screen` : "tap" in step ? `tap "${step.tap}"` : "type" in step ? `type "${step.type}" into "${step.into}"` : "see" in step ? `see "${step.see}"` : `not see "${step.notSee}"`

export const describeFlow = (flow: UserFlow): string => `${flow.name}: ${flow.steps.map(describeStep).join(", then ")}`
