import { Agent, run as runAgent } from "@openai/agents"

import { isAppOwned } from "@app/shared/verify/ownership"
import type { Workspace } from "@app/shared/verify/types"
import { getFastModel } from "@/lib/agent/config"
import { rawUsageOf, recordModelCall } from "../usage/record"
import { traceAgent } from "../tracing/context"
import { diffWorkspaces } from "@/lib/versions/diff"

// A fix sometimes rewrites more than it was asked to and drops something people use: a list that showed "mine and the
// ones I sent" came back showing only mine. Every gate passes, and a connected app is drawn without its records, so
// comparing how the screens look shows nothing either. The removed lines do.

const INSTRUCTIONS = `You compare a phone app's code before and after an assistant changed it, to find anything people could see or do before and can't any more, that they did not ask to lose.
You get the person's request and the changed files as a diff: "-" lines were removed, "+" lines were added, the rest is unchanged.
A loss is one of:
- a list or count that now leaves out records it used to include (a condition dropped from an "or", a new filter, a lower limit)
- a button, field, section, message, link or piece of information that is gone and has no replacement in the diff
- an action that no longer does part of what it did (saves fewer fields, no longer updates something else, no longer checks or confirms)
Not a loss:
- what the request asks to remove, replace or stop, or what has to go to fix the problem it describes: records or actions the person says are wrong, a wrong value, a wrong filter
- any detail of an item, its status, date and price included, when the request lists what the item should show ("only the photo and the name"): the person chose what stays, so whatever else that item showed was asked to go
- something people can still do or see another way on the same screen (a card that opens the event without its own button)
- when the request asks for a redesign, or for less, simpler, cleaner or minimal: decoration, summaries and extra details that made way for it. What is still a loss then: the only way to do something (search, filter, add, edit, delete, open another screen), or, when the request did not list what to show, a fact people need to use the item (its date, price or status)
- code that was moved, renamed or written differently and does the same; imports, comments, types, styling
- anything you are unsure about
Reply with exactly "OK" when nothing is lost. Otherwise reply "LOST: " and one or two plain sentences naming what people could see or do before and can't now, and on which screen. No code.`

const SIGN = { remove: "- ", add: "+ ", context: "  " }
const MAX_DIFF_CHARS = 24_000

/** The changed code of every app-owned file a change took lines out of; empty when it only added, which can't lose anything. */
export function removedCode(before: Workspace, after: Workspace): string {
  return diffWorkspaces(before.files, after.files)
    .filter((f) => isAppOwned(f.path) && /\.tsx?$/.test(f.path) && f.lines.some((l) => l.type === "remove" && l.line.trim()))
    .map((f) => `${f.path}:\n${f.lines.map((l) => SIGN[l.type] + l.line).join("\n")}`)
    .join("\n\n")
    .slice(0, MAX_DIFF_CHARS)
}

let reviewer: Agent | null = null

/** What a change took away that the request didn't ask to lose, in plain words, or null. A failed call is not a verdict: the change already passed its gates. */
export async function reviewLosses(request: string, removed: string): Promise<string | null> {
  if (!removed) return null
  try {
    reviewer ??= new Agent({ name: "Loss reviewer", model: getFastModel(), instructions: INSTRUCTIONS })
    const started = Date.now()
    const out = await traceAgent(reviewer.name, () => runAgent(reviewer!, `Request: ${request}\n\nChanges:\n${removed}`))
    recordModelCall(reviewer, rawUsageOf(out), Date.now() - started)
    const text = typeof out.finalOutput === "string" ? out.finalOutput.trim() : ""
    return /^LOST:/i.test(text) ? text.replace(/^LOST:\s*/i, "") : null
  } catch {
    return null
  }
}
