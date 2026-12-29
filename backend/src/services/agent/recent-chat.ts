import { desc, eq } from "drizzle-orm"

import { db, messages } from "@/db"
import { traceSpan } from "../tracing/context"

export type ChatRow = { sender: string; type: string | null; text: string; pipelineData: unknown }

export type RecentChat = {
  /** Prompt text for the router and the coder; empty when there is nothing before the current message. */
  block: string
  /** The files the most recent edit in this window changed, so a follow-up ("more", "still the same") reaches them again. */
  lastEditTargets: string[]
}

const WINDOW = 8
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)

type Meta = { screenId?: unknown; edit?: { targets?: unknown; instruction?: unknown } }

/**
 * The router and the coder see one message at a time, so "more", "it" and
 * "still the same" mean nothing to them. This is the thread before the
 * current message: what the person said, what the assistant answered, and,
 * for an edit, the instruction it was resolved to and the files it touched.
 * `rowsNewestFirst` includes the current message, which is left out.
 */
export function formatRecentChat(rowsNewestFirst: ChatRow[]): RecentChat {
  const rows = (rowsNewestFirst[0]?.sender === "user" ? rowsNewestFirst.slice(1) : rowsNewestFirst).slice(0, WINDOW).reverse()
  let lastEditTargets: string[] = []
  const lines: string[] = []
  for (const r of rows) {
    const meta = (r.pipelineData ?? {}) as Meta
    if (r.sender === "user") {
      const screen = typeof meta.screenId === "string" && meta.screenId ? ` (about the "${meta.screenId}" screen)` : ""
      lines.push(`Person${screen}: ${clip(r.text, 400)}`)
    } else if (r.type === "plan") {
      lines.push("Assistant: proposed the app plan.")
    } else if (r.type === "build") {
      lines.push("Assistant: built the screens.")
    } else {
      const { instruction, targets } = meta.edit ?? {}
      const files = Array.isArray(targets) ? targets.filter((t): t is string => typeof t === "string") : []
      if (typeof instruction === "string" && files.length) {
        lastEditTargets = files
        lines.push(`Assistant: ${clip(r.text, 300)}\n  (edit it ran: "${clip(instruction, 300)}" on ${files.join(", ")})`)
      } else {
        lines.push(`Assistant: ${clip(r.text, 400)}`)
      }
    }
  }
  return {
    block: lines.length ? `Conversation so far (oldest first; the latest message comes after it):\n${lines.join("\n")}` : "",
    lastEditTargets,
  }
}

export async function loadRecentChat(projectId: string): Promise<RecentChat> {
  return traceSpan("db", "load recent chat", async () => {
    const rows = await db
      .select({ sender: messages.sender, type: messages.type, text: messages.text, pipelineData: messages.pipelineData })
      .from(messages)
      .where(eq(messages.projectId, projectId))
      .orderBy(desc(messages.createdAt))
      .limit(WINDOW + 1)
    return formatRecentChat(rows)
  })
}
