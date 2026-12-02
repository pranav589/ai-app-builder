// Rebuilding screens that failed to build. The platform knows which ones failed,
// so neither a chat "retry" nor the end-of-build second chance has to wait on the
// planner model remembering to call a tool.

import { isGatewayError } from "@/lib/verify/retry"
import type { GeneratedScreen } from "@app/shared/agent/types"

const RETRY_MESSAGE = /^\s*(?:(?:please|pls)\s+)?(?:(?:can|could)\s+you\s+)?(?:retry|re-?try|try\s+again|rebuild|re-?build|redo|build\s+(?:them|it|those)\s+again)\b[\s\S]{0,60}$/i

/** A short message that only asks for another go ("retry", "please try again", "rebuild the failed screens"). */
export const asksForRetry = (text: string) => RETRY_MESSAGE.test(text) && text.trim().length <= 80

const WHOLE_APP = /\b(?:entire|whole|all|everything|app)\b/i

/** A retry that names the whole app: with nothing failed, it still runs a build, which recompiles the shell and rebuilds anything out of date. */
export const asksForFullRebuild = (text: string) => asksForRetry(text) && WHOLE_APP.test(text)

export const failedScreens = (screens: GeneratedScreen[]) => screens.filter((s) => s.state === "error")

/** Screens lost to a gateway outage or rate limit, which a later attempt can recover: unlike a screen the verifier rejected, they never got a fair try. */
export const gatewayFailedIds = (screens: GeneratedScreen[]) => failedScreens(screens).filter((s) => s.error && isGatewayError(new Error(s.error))).map((s) => s.id)
