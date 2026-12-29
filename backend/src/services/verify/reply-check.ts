import { Agent, run as runAgent } from "@openai/agents"

import { getFastModel } from "@/lib/agent/config"
import { rawUsageOf, recordModelCall } from "../usage/record"
import { traceAgent } from "../tracing/context"

const INSTRUCTIONS = `You check what an app-editing assistant told a non-technical person against what it actually changed.
You get the request, the assistant's reply, and evidence: the layout lines that changed and the lines added to files.
Reply with ONLY the reply text to show the person:
- If every claim in the reply is supported by the evidence, return the reply unchanged.
- If the reply claims something the evidence does not show (a bigger photo, a different colour, more space) that the person did not ask about or that is not in the code, remove that claim. Keep what is supported.
- Never invent a change. Keep it to one or two plain sentences with no file, component or code names.`

// Built on first use: the model settings come from env that tests and tools don't have.
let checker: Agent | null = null

/** The reply with any claim the change doesn't back up taken out. The edit is already done, so a failure here keeps the original reply. */
export async function groundReply(request: string, reply: string, evidence: string): Promise<string> {
  try {
    checker ??= new Agent({ name: "Reply checker", model: getFastModel(), instructions: INSTRUCTIONS })
    const started = Date.now()
    const out = await traceAgent(checker.name, () => runAgent(checker!, `Request: ${request}\n\nAssistant's reply: ${reply}\n\nEvidence:\n${evidence}`))
    recordModelCall(checker, rawUsageOf(out), Date.now() - started)
    const text = typeof out.finalOutput === "string" ? out.finalOutput.trim() : ""
    return text || reply
  } catch {
    return reply
  }
}
