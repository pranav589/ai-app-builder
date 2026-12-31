// Tries a finished app the way a tester would: given a hand-written goal ("post a listing called X, then find it"), a
// model picks one tap or keystroke at a time from what is on the screen until the goal is met or can't be. The plan's
// own flows are written by the planner being measured, name the labels to use, and may not cover what was asked for;
// these goals come from the prompt alone. The model only drives: what counts as proof is checked on the page.

import { Agent, run as runAgent } from "@openai/agents"
import { z } from "zod"
import { tool } from "@openai/agents"

import { DEVICES } from "@app/shared/preview/devices"
import type { LabelStep } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"
import { getFastModel } from "@/lib/agent/config"
import { isGatewayError } from "@/lib/verify/retry"
import { runStep, showsText } from "@/lib/verify/flows"
import { getBrowser, openPhone, phoneSlot, type Phone } from "@/lib/verify/gates/responsive"
import { record, stopAfterToolCalls, type ToolCallLog } from "@/lib/verify/tools"
import { rawUsageOf } from "@/lib/usage/record"
import type { Feature } from "./apps"

export type FeatureResult = { feature: string; ok: boolean; reason: string; steps: string[]; costInr: number }

const MAX_STEPS = 18
/** A wrong turn by the tester is not a broken app, so a goal it misses is tried once more from the start. */
const TRIES = 2
const CALL_RETRIES = 3
/** The previous screen is only there to compare with ("did the filter change the list?"). */
const BEFORE_CHARS = 3000

const actParams = z.object({
  action: z.enum(["tap", "type", "home", "finish"]),
  target: z.string().describe("tap: the button, row or text to tap, copied exactly from the screen. type: the field's name, copied exactly. Else empty."),
  text: z.string().describe("type: what to type. finish: one sentence on what you saw. Else empty."),
  works: z.boolean().describe("finish only: true when the goal was met and you saw it on the screen."),
})
export type Action = z.infer<typeof actParams>

const INSTRUCTIONS = `You are testing a phone app. You get a goal, what you have done so far, and what is on the screen now. Call act once with the single next step.
- tap: something on the screen (a button, a row, a chip, a tab). type: into a field. home: go back to the app's first screen, when lost or to check that something was kept. finish: the goal is met (works true), or it can't be done in this app (works false).
- Copy targets exactly as listed. Scrolling isn't needed: everything on the page is listed, even below the fold.
- Never repeat a step that didn't work: try another way a person would try. A form may need other fields filled or something picked before it saves.
- If the app asks you to sign in or sign up, use name "Meera Shah", email "meera@example.com", password "secret-pass-1".
- Finish with works true only when the screen in front of you now shows the result the goal asks for. If the button does nothing, the result never shows or no part of the app offers this, finish with works false.`

const tester = () =>
  new Agent({
    name: "Feature tester",
    instructions: INSTRUCTIONS,
    model: getFastModel(),
    modelSettings: { maxTokens: 3000, reasoning: { effort: "low" } },
    tools: [tool({ name: "act", description: "The single next step.", parameters: actParams, execute: record("act") })],
    toolUseBehavior: stopAfterToolCalls,
  })

/** What a person can see, read or use, in page order: fields with what is typed in them, buttons with their state, then plain text. */
const SCREEN_SCRIPT = `(() => {
  const clean = (s) => (s || "").replace(/[\\uE000-\\uF8FF]/g, "").replace(/\\s+/g, " ").trim()
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden" }
  const out = []
  const push = (line) => { if (out[out.length - 1] !== line) out.push(line) }
  const visit = (el) => {
    if (el.matches('[data-pv-covered], [data-testid="pv-keyboard"], script, style')) return
    if (!shown(el) && el.children.length === 0) return
    const role = el.getAttribute("role")
    // The tab bar belongs to no screen, so it is asked whether it is the one that would get the tap.
    if (role === "tab") { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (r.bottom <= innerHeight && !(hit && el.contains(hit))) return }
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return push('field "' + clean(el.getAttribute("aria-label") || el.getAttribute("placeholder")) + '"' + (el.value ? ' holding "' + clean(el.value).slice(0, 80) + '"' : " (empty)"))
    if (["button", "tab", "switch", "checkbox", "radio", "link"].includes(role)) {
      const name = clean(el.getAttribute("aria-label") || el.innerText)
      const state = ["selected", "checked", "disabled"].filter((s) => el.getAttribute("aria-" + s) === "true").join(", ")
      if (name) push(role + ' "' + name.slice(0, 120) + '"' + (state ? " (" + state + ")" : ""))
    }
    for (const node of el.childNodes) {
      if (node.nodeType === 3) { const t = clean(node.textContent); if (t && shown(el)) push('text "' + t.slice(0, 160) + '"') }
      else if (node.nodeType === 1) visit(node)
    }
  }
  visit(document.body)
  return out.slice(0, 140).join("\\n")
})()`

async function look(phone: Phone): Promise<string> {
  // Also marks the screens underneath, which the script below leaves out.
  await showsText(phone, "")
  const page = String(await phone.page.evaluate(SCREEN_SCRIPT).catch(() => "(the screen can't be read)"))
  const open = phone.dialog.open
  return open ? `An alert is open: ${[...open.text, ...open.buttons.map((b) => `button "${b.text}"`)].join(" ")}\nBehind it:\n${page}` : page
}

async function nextAction(agent: Agent, prompt: string, cost: { inr: number }): Promise<Action | null> {
  for (let n = 1; ; n++) {
    try {
      const context: ToolCallLog = []
      const result = await runAgent(agent, prompt, { maxTurns: 1, context })
      cost.inr += rawUsageOf(result)?.cost ?? 0
      return (context[0]?.args as Action | undefined) ?? null
    } catch (e) {
      if (n >= CALL_RETRIES || !isGatewayError(e)) throw e
      await new Promise((r) => setTimeout(r, 4000 * n))
    }
  }
}

async function tryOnce(agent: Agent, phone: Phone, feature: Feature, routes: Record<string, string>, cost: { inr: number }): Promise<Omit<FeatureResult, "feature" | "costInr">> {
  const crashes: string[] = []
  phone.page.on("pageerror", (e) => crashes.push(e.message))
  await phone.reset("/")
  const steps: string[] = []
  let before = ""
  for (let n = 0; n < MAX_STEPS; n++) {
    if (crashes.length) return { ok: false, reason: `The app crashed: ${crashes[0]}`, steps }
    const now = await look(phone)
    const prompt = `Goal: ${feature.goal}\n\nSo far:\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n") || "(nothing yet)"}${before ? `\n\nOn the screen before your last step:\n${before.slice(0, BEFORE_CHARS)}` : ""}\n\nOn the screen now:\n${now}`
    before = now
    const act = await nextAction(agent, prompt, cost)
    if (!act) {
      steps.push("(no step chosen)")
      continue
    }
    if (act.action === "finish") {
      if (!act.works) return { ok: false, reason: act.text, steps }
      // Its word isn't enough when the goal leaves a mark of its own on the page.
      if (feature.proof && !(await showsText(phone, feature.proof))) {
        steps.push(`finish: refused, "${feature.proof}" is not on the screen in front of you`)
        continue
      }
      return { ok: true, reason: act.text, steps }
    }
    if (act.action === "home") {
      await phone.reset("/")
      steps.push("went back to the first screen")
      continue
    }
    const step: LabelStep = act.action === "tap" ? { tap: act.target } : { type: act.text, into: act.target }
    const problem = await runStep(phone, step, routes)
    const done = act.action === "tap" ? `tapped "${act.target}"` : `typed "${act.text}" into "${act.target}"`
    // Told once, it kept tapping the same missing thing until it ran out of steps.
    const again = problem && steps.some((s) => s.startsWith(`${done}: `)) ? " You already tried this: do something else, such as home." : ""
    steps.push(`${done}${problem ? `: ${problem}${again}` : ""}`)
  }
  return { ok: false, reason: `Not done after ${MAX_STEPS} steps.`, steps }
}

/** Null when there is no browser to try the app in. */
export async function testFeatures(ws: Workspace, features: Feature[], routes: Record<string, string>): Promise<FeatureResult[] | null> {
  const browser = await getBrowser()
  if (!browser) return null
  const agent = tester()
  const profile = DEVICES.find((d) => d.id === "iphone-16") ?? DEVICES[0]
  return Promise.all(
    features.map((feature) =>
      phoneSlot(async () => {
        const cost = { inr: 0 }
        let last: Omit<FeatureResult, "feature" | "costInr"> = { ok: false, reason: "never tried", steps: [] }
        for (let n = 0; n < TRIES && !last.ok; n++) {
          let phone: Phone | undefined
          try {
            phone = await openPhone(browser, ws, profile, false)
            last = await tryOnce(agent, phone, feature, routes, cost)
          } catch (e) {
            // An outage says nothing about the app: better no score than a wrong one.
            if (isGatewayError(e)) throw e
            last = { ok: false, reason: `The app didn't start: ${e instanceof Error ? e.message : String(e)}`, steps: [] }
          } finally {
            await phone?.context.close().catch(() => {})
          }
        }
        return { feature: feature.name, ...last, costInr: cost.inr }
      })
    )
  )
}
