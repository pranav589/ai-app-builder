import type { Agent } from "@openai/agents"

/**
 * The output budget ran out before any visible output: hidden reasoning ate
 * it. Sending the same request again fails the same way, so the retry needs
 * reasoning off and more room. Returns the agent to retry with, or `null`
 * when `msg` isn't that failure (the caller should fall back to a plain
 * delayed retry instead). Shared by every retry loop.
 */
export function retryWithMoreRoom(agent: Agent, msg: string): Agent | null {
  if (!/finish_reason='?length/i.test(msg)) return null
  const s = agent.modelSettings
  const pd = s.providerData && "reasoning" in s.providerData ? { ...s.providerData, reasoning: { enabled: false } } : s.providerData
  return agent.clone({ modelSettings: { ...s, reasoning: { effort: "none" }, providerData: pd, maxTokens: Math.min(32_000, Math.round((s.maxTokens ?? 16_000) * 1.5)) } })
}
