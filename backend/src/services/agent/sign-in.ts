import type { PlanScreen } from "@app/shared/agent/types"

const SIGN_IN = /\b(sign[- ]?in|sign[- ]?up|log[- ]?in|register|create (an )?account|authenticat)/i

/** Whether planned screens include a way to sign in, which everything that belongs to a person needs. */
export const hasSignIn = (screens: Pick<PlanScreen, "id" | "name" | "purpose">[]) => screens.some((s) => SIGN_IN.test(`${s.id} ${s.name} ${s.purpose}`))
