import { Agent, run as runAgent } from "@openai/agents"

import { getFastModel } from "@/lib/agent/config"
import { DEVICES } from "@app/shared/preview/devices"
import type { Workspace } from "@app/shared/verify/types"
import { getBrowser, openPhone } from "./gates/responsive"
import { pathnameOf } from "./gates/render-host"

const SETTLE_MS = 500
const MAX_SHOTS = 3

const INSTRUCTIONS = `You review screenshots of a phone app after someone asked to change how it looks.
Judge two things: does the app now look the way the request says, and is anything broken (text cut off or overlapping, unreadable contrast, a control that looks wrong next to its neighbours)?
Reply with exactly "OK" when both are fine. Otherwise reply "FIX: " and one or two plain sentences saying what is wrong and what to change.
Only report what the requested change itself left undone or caused. Anything that was probably already like that is not your concern, and neither are other changes you would like.
A list continuing past the bottom edge or under the tab bar is scrolling, not clipping. Colours of photos and sample data are not problems.`

let reviewer: Agent | null = null

/** PNGs (base64) of up to a few screens as an iPhone draws them, or none when there is no browser: the review then simply doesn't happen. */
export async function screenshotScreens(ws: Workspace, screens: string[]): Promise<string[]> {
  const browser = await getBrowser()
  if (!browser) return []
  const profile = DEVICES.find((d) => d.id === "iphone-16") ?? DEVICES[0]
  const phone = await openPhone(browser, ws, profile, false).catch(() => null)
  if (!phone) return []
  try {
    const shots: string[] = []
    for (const screen of screens.slice(0, MAX_SHOTS)) {
      await phone.reset(pathnameOf(screen))
      await phone.page.waitForTimeout(SETTLE_MS)
      shots.push((await phone.page.screenshot()).toString("base64"))
    }
    return shots
  } finally {
    await phone.context.close().catch(() => {})
  }
}

/** What the model sees is wrong with the screens against the request, or null when they look right. A failure here is not a verdict: the edit already passed its gates. */
export async function reviewLook(request: string, shots: string[]): Promise<string | null> {
  if (!shots.length) return null
  try {
    reviewer ??= new Agent({ name: "Look reviewer", model: getFastModel(), instructions: INSTRUCTIONS })
    const content = [{ type: "input_text", text: `Request: ${request}` }, ...shots.map((s) => ({ type: "input_image", image: `data:image/png;base64,${s}` }))]
    const out = await runAgent(reviewer, [{ type: "message", role: "user", content }] as never)
    const text = typeof out.finalOutput === "string" ? out.finalOutput.trim() : ""
    return /^FIX:/i.test(text) ? text.replace(/^FIX:\s*/i, "") : null
  } catch {
    return null
  }
}
