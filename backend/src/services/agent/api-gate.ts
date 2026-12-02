// Before anything is planned, the API URLs in the person's latest message are tested. A broken API caught here costs
// one chat message; caught after a plan and a build it costs a whole app written against a guess.

import { and, desc, eq } from "drizzle-orm"

import { db, messages } from "@/db"
import { probeUrls, samplesBlock, urlsIn, type Probe } from "../api-probe/sample"
import { id, saveMessage } from "./history"
import type { LiveRun } from "./registry"

/** The planner's question about an API: a reply with no plan that mentions one and asks something. */
export const isApiQuestion = (text: string) => /\bAPIs?\b/.test(text) && text.includes("?")

function failureText(probes: Probe[]) {
  const bad = probes.filter((p) => !p.ok)
  const list = bad.map((p) => `- ${p.url}\n  ${p.reason}`).join("\n")
  const ok = probes.length - bad.length
  return `I tested ${bad.length > 1 ? "those APIs" : "that API"} before planning anything, and ${bad.length > 1 ? "some aren't" : "it isn't"} working:\n\n${list}\n\n${
    ok ? `The other ${ok === 1 ? "one" : `${ok}`} worked. ` : ""
  }Send me a working HTTPS URL and I'll test it, or say "use sample data" and I'll build the app with realistic sample data instead.`
}

/**
 * `blocked` means the reply is already in the chat and nothing should be planned. Otherwise `samples` holds the
 * real responses of the working APIs (empty when the message had none), for the planner to plan around.
 */
export async function checkRequestedApis(run: LiveRun, projectId: string): Promise<{ blocked: boolean; samples: string }> {
  const [last] = await db
    .select({ text: messages.text })
    .from(messages)
    .where(and(eq(messages.projectId, projectId), eq(messages.sender, "user")))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  const urls = urlsIn(last?.text ?? "")
  if (!urls.length) return { blocked: false, samples: "" }

  run.emit({ type: "status", text: urls.length > 1 ? "Testing your APIs" : "Testing your API" })
  const probes = await probeUrls(urls)
  if (probes.every((p) => p.ok)) return { blocked: false, samples: samplesBlock(probes) }

  const messageId = id("msg")
  run.emit({ type: "message_start", id: messageId })
  const saved = await saveMessage(projectId, { id: messageId, sender: "assistant", kind: "standard", text: failureText(probes) })
  run.emit({ type: "message_done", message: saved })
  return { blocked: true, samples: "" }
}
