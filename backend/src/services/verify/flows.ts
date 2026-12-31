// Plays a plan's user flows in the preview, as a person would: open a screen, tap a button, type into a field, look
// for the result. The other gates prove each screen renders and fits; this proves the features work ("add to cart"
// adds to the cart). It drives the same Chromium page as the responsive gate (openPhone), so the app runs on its
// in-memory backend, seeded from the app's data, with no network but the public APIs it reads (live-answers.ts).
//
// Steps find things the way a person does, by a label or visible text, so a flow written before the screens (by the
// planner) still applies to whatever code the coder wrote, as long as the labels it was told to use are there.

import type { Locator, Page } from "playwright-core"

import { DEVICES } from "@app/shared/preview/devices"
import { describeStep, savedTextsToFind } from "@app/shared/agent/flows"
import type { FlowStep, UserFlow } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"
import { getBrowser, openPhone, phoneSlot, type Phone } from "./gates/responsive"
import { pathnameOf } from "./gates/render-host"
import { liveAnswers } from "./live-answers"
import { traceSpan } from "../tracing/context"

export type FlowResult = {
  flow: string
  ok: boolean
  /** 1-based index of the step that failed. */
  failedStep?: number
  /** What went wrong, in words a repair prompt can act on. */
  problem?: string
  /** What was on the screen when it failed: its texts and labels, for the repair. */
  screen?: string
  /** Ids of the screens the flow went through before it failed, the last one being where it failed. */
  screens?: string[]
}

const PROFILE = DEVICES.find((d) => d.id === "iphone-16") ?? DEVICES[0]
const STEP_TIMEOUT_MS = 2500
/** Taps and typing start async work (a store write, a navigation); the next step looks after it lands. */
const SETTLE_MS = 250
const BUDGET_MS = Number(process.env.FLOW_BUDGET_MS) || 90_000

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const exactly = (s: string) => new RegExp(`^\\s*${escape(s.trim())}\\s*$`, "i")
const containing = (s: string) => new RegExp(escape(s.trim()), "i")

const COVERED = "data-pv-covered"
/**
 * Marks the screens lying under another one. The stack keeps them mounted and, to the browser, visible, so without
 * this a flow could "see" a text the person has left behind, or tap a button they can't reach. Only screens are
 * compared with each other: what is behind an alert, a sheet inside the screen or the keyboard still counts.
 */
const MARK_COVERED_SCRIPT = `(() => {
  const bodies = [...document.querySelectorAll('[data-testid="pv-screen-body"]')]
  const top = new Set()
  for (const y of [0.45, 0.6, 0.75]) {
    const hit = document.elementsFromPoint(innerWidth / 2, innerHeight * y).map((el) => el.closest('[data-testid="pv-screen-body"]')).find(Boolean)
    if (hit) top.add(hit)
  }
  for (const b of bodies) b.toggleAttribute("${COVERED}", top.size > 0 && !top.has(b))
})()`

/** What `find` matches on the screen in front, not on the ones under it. */
async function inFront(page: Page, find: Locator): Promise<Locator> {
  await page.evaluate(MARK_COVERED_SCRIPT).catch(() => {})
  return find.and(page.locator(`:not([${COVERED}] *)`)).filter({ visible: true })
}

/** The first match on the screen in front, once there is one: a screen sliding in takes a moment to be on top. */
async function waitInFront(page: Page, find: () => Locator): Promise<Locator | null> {
  for (const until = Date.now() + STEP_TIMEOUT_MS; ; await page.waitForTimeout(150)) {
    const found = await inFront(page, find())
    if (await found.count()) return found.first()
    if (Date.now() > until) return null
  }
}

/** The texts and labels on the screen in front, deduplicated, for a failure report. */
const OUTLINE_SCRIPT = `(() => {
  const out = []
  const seen = new Set()
  // Icon-font glyphs (private use area) and single characters (the preview's on-screen keyboard keys) say nothing.
  const add = (s) => { s = (s || "").replace(/[\\uE000-\\uF8FF]/g, "").replace(/\\s+/g, " ").trim(); if (s.length > 1 && s.length < 80 && !seen.has(s)) { seen.add(s); out.push(s) } }
  const behind = (el) => !!el.closest('[${COVERED}], [data-testid="pv-keyboard"]')
  for (const el of document.querySelectorAll("[aria-label], input, textarea")) {
    if (behind(el)) continue
    const r = el.getBoundingClientRect()
    if (r.width && r.height) add(el.getAttribute("aria-label") || el.getAttribute("placeholder"))
  }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const p = walk.currentNode.parentElement
    if (!p || behind(p)) continue
    const r = p.getBoundingClientRect()
    if (r.width && r.height && getComputedStyle(p).visibility !== "hidden") add(walk.currentNode.textContent)
  }
  return out.slice(0, 60)
})()`

async function outline(phone: Phone): Promise<string> {
  await phone.page.evaluate(MARK_COVERED_SCRIPT).catch(() => {})
  const items = (await phone.page.evaluate(OUTLINE_SCRIPT).catch(() => [])) as string[]
  const open = phone.dialog.open
  const dialog = open ? `An alert is open: ${[...open.text, ...open.buttons.map((b) => `[${b.text}]`)].join(" ")}. Behind it: ` : ""
  return dialog + (items.length ? items.map((s) => `"${s}"`).join(", ") : "(nothing readable)")
}

const dialogShows = (phone: Phone, text: string) =>
  !!phone.dialog.open && [...phone.dialog.open.text, ...phone.dialog.open.buttons.map((b) => b.text)].some((t) => containing(text).test(t))

/**
 * A tap answers an open alert when it names one of its buttons. Otherwise the person closes the alert first, as on a
 * phone: with its cancel button, or its only button ("OK" on a notice), and the tap goes to the screen.
 */
function answerDialog(phone: Phone, label: string): boolean {
  const dialog = phone.dialog.open
  if (!dialog) return false
  phone.dialog.open = null
  const named = dialog.buttons.findIndex((b) => exactly(label).test(b.text))
  if (named >= 0) {
    dialog.choose(named)
    return true
  }
  const cancel = dialog.buttons.findIndex((b) => b.cancel)
  dialog.choose(cancel >= 0 ? cancel : dialog.buttons.length === 1 ? 0 : -1)
  return false
}

/** Whether a text is on the screen in front of the person. */
export const showsText = async (phone: Phone, text: string) => (await (await inFront(phone.page, phone.page.getByText(containing(text)))).count()) > 0

/** Runs one step; returns a problem, or null when it worked. */
export async function runStep(phone: Phone, step: FlowStep, routes: Record<string, string>): Promise<string | null> {
  const { page } = phone
  if ("open" in step) {
    const route = routes[step.open]
    if (!route) return `There is no "${step.open}" screen.`
    await phone.reset(route)
    return null
  }
  if ("tap" in step) {
    if (answerDialog(phone, step.tap)) {
      await page.waitForTimeout(SETTLE_MS)
      return null
    }
    // A heading often repeats a button's words ("Join group" over a Join group button), and a person taps the button.
    const anything = await waitInFront(page, () => page.getByLabel(exactly(step.tap)).or(page.getByText(exactly(step.tap))).or(page.getByRole("button", { name: exactly(step.tap) })))
    const buttons = await inFront(page, page.getByRole("button", { name: exactly(step.tap) }))
    const target = (await buttons.count()) ? buttons.first() : anything
    try {
      if (!target) throw new Error("not on the screen in front")
      await target.click({ timeout: STEP_TIMEOUT_MS })
    } catch {
      return `Nothing on the screen is labelled "${step.tap}", so it can't be tapped.`
    }
    await page.waitForTimeout(SETTLE_MS)
    return null
  }
  if ("type" in step) {
    const field = await waitInFront(page, () => page.getByLabel(exactly(step.into)).or(page.getByPlaceholder(containing(step.into))))
    try {
      if (!field) throw new Error("not on the screen in front")
      await field.fill(step.type, { timeout: STEP_TIMEOUT_MS })
    } catch {
      return `There is no text field labelled "${step.into}" on the screen.`
    }
    await page.waitForTimeout(SETTLE_MS)
    return null
  }
  if ("see" in step) {
    if (dialogShows(phone, step.see)) return null
    return (await waitInFront(page, () => page.getByText(containing(step.see)))) ? null : `"${step.see}" never appeared on the screen.`
  }
  const gone = async () => !dialogShows(phone, step.notSee) && (await (await inFront(page, page.getByText(containing(step.notSee)))).count()) === 0
  for (const until = Date.now() + STEP_TIMEOUT_MS; Date.now() < until; await page.waitForTimeout(150)) if (await gone()) return null
  return `"${step.notSee}" is still on the screen.`
}

const segments = (pathname: string) => pathname.split("/").filter(Boolean)

/** The screen showing a pathname: "/habit/[id]" shows "/habit/abc". */
function screenAt(pathname: string, routes: Record<string, string>): string | undefined {
  const seen = segments(pathname)
  return Object.keys(routes).find((id) => {
    const route = segments(routes[id])
    return route.length === seen.length && route.every((seg, i) => /^\[.+\]$/.test(seg) || seg === seen[i])
  })
}

function screensVisited(phone: Phone, routes: Record<string, string>): string[] {
  const ids = phone.visited.flatMap((p) => screenAt(p, routes) ?? [])
  const last = ids.at(-1)
  return last ? [...new Set(ids.filter((id) => id !== last)), last] : []
}

async function runFlow(phone: Phone, flow: UserFlow, routes: Record<string, string>): Promise<FlowResult> {
  const crashes: string[] = []
  phone.page.on("pageerror", (e) => crashes.push(e.message))
  const saved = savedTextsToFind(flow)
  const before = saved.length ? await traceSpan("browser", "look for the saved text before", () => countOnScreens(phone, saved, routes)) : []
  // A flow that doesn't say where it starts starts where the app opens.
  if (!("open" in (flow.steps[0] ?? {}))) await phone.reset("/")
  for (const [i, step] of flow.steps.entries()) {
    const problem = await traceSpan("browser", describeStep(step), async (span) => {
      const failed = await runStep(phone, step, routes)
      if (failed) span.set({ status: "error", error: failed })
      return failed
    })
    if (problem || crashes.length) {
      const why = crashes.length ? `The app crashed: ${crashes[0]}` : problem!
      return { flow: flow.name, ok: false, failedStep: i + 1, problem: `Step ${i + 1} (${describeStep(step)}): ${why}`, screen: await outline(phone), screens: screensVisited(phone, routes) }
    }
  }
  if (!saved.length) return { flow: flow.name, ok: true }
  const visited = screensVisited(phone, routes)
  const screen = await outline(phone)
  const after = await traceSpan("browser", "look for the saved text after", () => countOnScreens(phone, saved, routes))
  if (after.some((n, i) => n > before[i])) return { flow: flow.name, ok: true }
  return {
    flow: flow.name,
    ok: false,
    failedStep: flow.steps.length,
    problem: `After the last step, what this flow typed and saved (${saved.map((t) => `"${t}"`).join(", ")}) didn't show up anywhere new when the app's screens were opened again, so it wasn't saved, or isn't shown where people would look for it.`,
    screen,
    screens: visited,
  }
}

/**
 * The planner's flows often stop at the Save tap, which proves the form works but not that anything was kept. So the
 * screens are opened before the flow and again after it, as a person would come back to them (the data stays), and
 * one of the typed texts must show up more often on one of them. Counting, not just looking, because the sample data
 * may already hold the same words ("Push Day"). Screens that need an id (a detail) can't be opened alone: skipped.
 * One count per screen and text, in a fixed order.
 */
async function countOnScreens(phone: Phone, texts: string[], routes: Record<string, string>): Promise<number[]> {
  const counts: number[] = []
  for (const route of [...new Set(Object.values(routes).filter((r) => !r.includes("[")))].sort()) {
    await phone.reset(route)
    for (const text of texts) counts.push(await (await inFront(phone.page, phone.page.getByText(containing(text)))).count())
  }
  return counts
}

/** Screen id -> the pathname it is shown at ("/cart"), for runFlows. */
export const routesOf = (screens: { id: string; path?: string }[]): Record<string, string> =>
  Object.fromEntries(screens.flatMap((s) => (s.path ? [[s.id, pathnameOf(s.path)]] : [])))

/**
 * Plays each flow from a fresh copy of the app and its seed data. `routes` maps screen ids to their paths ("/cart").
 * Null when there is no browser: like the responsive gate, a missing browser never fails a build. A flow that failed
 * while a public API it reads didn't answer is left out: that proves nothing about the app.
 */
export async function runFlows(ws: Workspace, flows: UserFlow[], routes: Record<string, string>): Promise<FlowResult[] | null> {
  return traceSpan("step", "play flows", async (span) => {
    span.set({ input: flows.map((f) => f.name) })
    const browser = await getBrowser()
    if (!browser) return null
    const deadline = Date.now() + BUDGET_MS
    const results: FlowResult[] = []
    const goLive = liveAnswers(ws)
    for (const flow of flows) {
      if (Date.now() > deadline) break
      const played = await traceSpan("browser", `flow: ${flow.name}`, (flowSpan) => {
          const asked = Date.now()
          return phoneSlot(async (): Promise<FlowResult | null> => {
            flowSpan.set({ queueMs: Date.now() - asked })
            let phone: Phone | undefined
            let result: FlowResult
            try {
              phone = await openPhone(browser, ws, PROFILE, false)
              const unanswered = await goLive(phone)
              result = await runFlow(phone, flow, routes)
              if (!result.ok && unanswered.count) {
                flowSpan.set({ output: "left out: a public API didn't answer" })
                return null
              }
            } catch (e) {
              result = { flow: flow.name, ok: false, problem: `The app didn't start: ${e instanceof Error ? e.message : String(e)}` }
            } finally {
              await phone?.context.close().catch(() => {})
            }
            flowSpan.set({ output: result, ...(!result.ok && { status: "error", error: result.problem }) })
            return result
          })
        })
      if (played) results.push(played)
    }
    return results
  })
}
