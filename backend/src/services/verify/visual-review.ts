import { Agent, run as runAgent } from "@openai/agents"

import { getFastModel } from "@/lib/agent/config"
import { rawUsageOf, recordModelCall } from "../usage/record"
import { traceAgent, traceSpan } from "../tracing/context"
import { DEVICES } from "@app/shared/preview/devices"
import type { Workspace } from "@app/shared/verify/types"
import { getBrowser, openPhone } from "./gates/responsive"
import { pathnameOf } from "./gates/render-host"

const SETTLE_MS = 500
// Photos come from the CDN when a shot is taken as seen: give them time to arrive and fade in.
const PHOTO_SETTLE_MS = 2000
const MAX_SHOTS = 3

const INSTRUCTIONS = `You review screenshots of a phone app after someone asked to change how it looks.
Judge two things: does the app now look the way the request says, and is anything broken (text cut off or overlapping, unreadable contrast, a control that looks wrong next to its neighbours)?
Reply with exactly "OK" when both are fine. Otherwise reply "FIX: " and one or two plain sentences saying what is wrong and what to change.
Only report what the requested change itself left undone or caused. Anything that was probably already like that is not your concern, and neither are other changes you would like.
A list continuing past the bottom edge or under the tab bar is scrolling, not clipping. Colours of photos and sample data are not problems.`

let reviewer: Agent | null = null

/** PNGs (base64) of up to a few screens as an iPhone (or `device`) draws them, or none when there is no browser: the review then simply doesn't happen. */
export async function screenshotScreens(ws: Workspace, screens: string[], { max = MAX_SHOTS, fonts = false, device = "iphone-16" } = {}): Promise<string[]> {
  return traceSpan("step", "screenshots", async () => {
    const browser = await getBrowser()
    if (!browser) return []
    const profile = DEVICES.find((d) => d.id === device) ?? DEVICES[0]
    const phone = await openPhone(browser, ws, profile, false, fonts).catch(() => null)
    if (!phone) return []
    try {
      const shots: string[] = []
      for (const screen of screens.slice(0, max)) {
        await traceSpan("browser", `screenshot ${screen}`, async () => {
          await phone.reset(pathnameOf(screen))
          await phone.page.waitForTimeout(fonts ? PHOTO_SETTLE_MS : SETTLE_MS)
          shots.push((await phone.page.screenshot()).toString("base64"))
        })
      }
      return shots
    } finally {
      await phone.context.close().catch(() => {})
    }
  }, { screens: screens.slice(0, max) })
}

/** What the model sees is wrong with the screens against the request, or null when they look right. A failure here is not a verdict: the edit already passed its gates. */
export async function reviewLook(request: string, shots: string[]): Promise<string | null> {
  if (!shots.length) return null
  try {
    reviewer ??= new Agent({ name: "Look reviewer", model: getFastModel(), instructions: INSTRUCTIONS })
    const content = [{ type: "input_text", text: `Request: ${request}` }, ...shots.map((s) => ({ type: "input_image", image: `data:image/png;base64,${s}` }))]
    const started = Date.now()
    const out = await traceAgent(reviewer.name, () => runAgent(reviewer!, [{ type: "message", role: "user", content }] as never))
    recordModelCall(reviewer, rawUsageOf(out), Date.now() - started)
    const text = typeof out.finalOutput === "string" ? out.finalOutput.trim() : ""
    return /^FIX:/i.test(text) ? text.replace(/^FIX:\s*/i, "") : null
  } catch {
    return null
  }
}

const DESIGN_INSTRUCTIONS = `You are a senior mobile product designer reviewing screenshots of a freshly built phone app, one image per screen, in the order listed. Report only problems from this list, each one concrete and visible in the image:
- no focal point: nothing clearly leads, or two elements of the same size and weight compete
- flat type: title, headings and body look almost the same size or weight
- color misuse: the primary color floods a large area or sits on many elements at once, or a second saturated color appears
- crowded or uneven spacing: items touching, sections not separated more than their items, content jammed against the screen edge
- generic structure: a grid of identical icon + title + sentence cards, a card inside a card, a colored bar down the side of a card, emoji used as icons
- broken: text cut off or overlapping, unreadable contrast, a control that looks wrong next to its neighbours
Do not suggest extras, new features or taste preferences. A list running past the bottom edge is scrolling, not a problem. A gradient tile with an icon stands for a photo that is still loading, and is not a problem. Photo colors and sample data are not problems.
Reply "OK" when no screen has a problem. Otherwise one line per screen with a problem, exactly: FIX <screen id>: <one or two sentences naming what is wrong and the concrete change>. At most three lines, worst first.`

/** The "FIX <id>: ..." lines of a design review that name a known screen, worst first; empty when the review said OK or named nothing usable. */
export function parseDesignVerdict(text: string, ids: string[]): { id: string; problem: string }[] {
  const found: { id: string; problem: string }[] = []
  for (const line of text.split("\n")) {
    const m = /^FIX\s+([\w-]+)\s*:\s*(.+)$/i.exec(line.trim())
    if (m && ids.includes(m[1]) && !found.some((f) => f.id === m[1])) found.push({ id: m[1], problem: m[2].trim() })
  }
  return found
}

let designReviewer: Agent | null = null

/** What is visibly wrong with each of the freshly built screens (`shots[i]` is screen `screens[i]`), or nothing. A failure is not a verdict: the screens already passed their gates. */
export async function reviewDesign(app: string, screens: { id: string; name: string; purpose: string }[], shots: string[]): Promise<{ id: string; problem: string }[]> {
  if (!shots.length) return []
  try {
    designReviewer ??= new Agent({ name: "Design reviewer", model: getFastModel(), instructions: DESIGN_INSTRUCTIONS })
    const listed = screens.slice(0, shots.length).map((s, i) => `${i + 1}. id "${s.id}": ${s.name}, ${s.purpose}`).join("\n")
    const content = [{ type: "input_text", text: `App: ${app}\nScreens, in image order:\n${listed}` }, ...shots.map((p) => ({ type: "input_image", image: `data:image/png;base64,${p}` }))]
    const started = Date.now()
    const out = await traceAgent(designReviewer.name, () => runAgent(designReviewer!, [{ type: "message", role: "user", content }] as never))
    recordModelCall(designReviewer, rawUsageOf(out), Date.now() - started)
    return parseDesignVerdict(typeof out.finalOutput === "string" ? out.finalOutput : "", screens.map((s) => s.id))
  } catch {
    return []
  }
}
