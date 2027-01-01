// Before anything is planned, the API URLs in the person's latest message are tested. A broken API caught here costs
// one chat message; caught after a plan and a build it costs a whole app written against a guess.

import { and, desc, eq } from "drizzle-orm"

import { db, messages } from "@/db"
import { probeUrls, samplesBlock, urlsIn, type Probe } from "../api-probe/sample"
import { id, saveMessage } from "./history"
import type { LiveRun } from "./registry"

/** The planner's question about an API: a reply with no plan that asks something and gives an address, whatever it calls it ("a public market feed"), or mentions one without. */
export const isApiQuestion = (text: string) => text.includes("?") && (urlsIn(text).length > 0 || /\b(APIs?|live feeds?)\b/.test(text))

/** What an assistant message that asked about an API keeps in its `pipelineData`: the URLs it suggested that answered. */
export type ApiQuestion = { apiQuestion: true; suggestedApis: string[] }

export function apiQuestionOf(meta: unknown): ApiQuestion | null {
  const m = meta as Partial<ApiQuestion> | null
  return m?.apiQuestion ? { apiQuestion: true, suggestedApis: Array.isArray(m.suggestedApis) ? m.suggestedApis : [] } : null
}

/**
 * Tests the APIs a question suggests before the person is asked to agree to them: the model writes URLs from memory. One
 * chance to replace those that don't answer; any that still don't are named in the question, so nobody says yes to a dead link.
 */
export async function testSuggestedApis(question: string, askAgain: (note: string) => Promise<string>, given = ""): Promise<{ text: string; working: string[] }> {
  const theirs = new Set(urlsIn(given))
  const test = (text: string) => probeUrls(urlsIn(text).filter((u) => !theirs.has(u)))
  const isOpen = (p: Probe) => p.ok && !p.needsKey
  let text = question
  let probes = await test(text)
  if (!probes.every(isOpen)) {
    const results = probes.map((p) => `- ${p.url}: ${isOpen(p) ? "works" : p.needsKey ? "needs a key" : `not working. ${p.reason}`}`).join("\n")
    const again = await askAgain(
      `The person has not seen your question yet. The APIs you suggested were just tested:\n${results}\nWrite the whole question again, keeping the ones that work and replacing the others with a free API that needs no key and that you are sure of, or leaving them out and saying that part will use sample data. Do not mention this test.`
    ).catch(() => "")
    if (isApiQuestion(again)) {
      text = again
      probes = await test(text)
    }
  }
  const dead = probes.filter((p) => !isOpen(p))
  if (dead.length) text += `\n\nI tested these just now and couldn't use ${dead.map((p) => p.url).join(" or ")}, so I'd use sample data for that part.`
  return { text, working: probes.filter(isOpen).map((p) => p.url) }
}

const endpointOf = (url: string) => url.split(/[?#]/)[0].replace(/\/$/, "")

/**
 * The plan's APIs that the person gave or was asked about; any other URL was never agreed to, so it is dropped. Matched
 * without the query, which the model may retype, and returned as the URL that was tested.
 */
export function agreedApis(planned: string[] | undefined, known: string[]): string[] {
  const match = (url: string) => known.find((k) => k === url) ?? known.find((k) => endpointOf(k) === endpointOf(url))
  return [...new Set((planned ?? []).flatMap((u) => match(u) ?? []))]
}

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
