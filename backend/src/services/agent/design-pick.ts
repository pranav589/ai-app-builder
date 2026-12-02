import { getAgents, runWithTools } from "./agents"
import { designPickPrompt } from "./prompts"
import { toolCallsToDesignPreset } from "./tools"
import { withUsageContext } from "../usage/context"

/**
 * The design preset that best fits an app prompt, or null (the built-in
 * default design) when the call fails or names nothing: a project must still
 * be created if this fast call has a bad moment.
 */
export async function pickDesignPreset(prompt: string, projectId: string) {
  try {
    const { toolCalls } = await withUsageContext({ projectId, step: "design-pick" }, () =>
      runWithTools(getAgents().designPicker, designPickPrompt(prompt))
    )
    return toolCallsToDesignPreset(toolCalls)
  } catch (e) {
    console.warn("design pick failed, using the default design", e instanceof Error ? e.message : e)
    return null
  }
}
