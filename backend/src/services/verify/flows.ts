// Plays a plan's user flows in the preview, as a person would: open a screen, tap a button, type into a field, look
// for the result. The other gates prove each screen renders and fits; this proves the features work ("add to cart"
// adds to the cart). It drives the same Chromium page as the responsive gate (openPhone), so the app runs on its
// in-memory backend, seeded from the app's data, with no network but the public APIs it reads (live-answers.ts).
//
// A planned flow never depends on wording: its controls are found by the testIDs the screens were made to have
// (gates/flow-controls.ts), and its result is read from what the app stored (saved-data.ts). Flows written against an
// app that already exists (the evals) may instead name labels and visible text.

import type { Locator, Page } from "playwright-core"

import { DEVICES } from "@app/shared/preview/devices"
import { describeStep, flowControls, isPlannedFlow, isPlannedStep, namesControl } from "@app/shared/agent/flows"
import type { LabelStep, PlannedStep, UserFlow } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"
import { getBrowser, openPhone, phoneSlot, type Phone } from "./gates/responsive"
import { pathnameOf } from "./gates/render-host"
import { liveAnswers } from "./live-answers"
import { newlyHolds, savedData, type SavedData } from "./saved-data"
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

/** A planned flow has no step for an alert, since it can't know whether the app asks: the person wanted what they pressed, so they agree. */
function agreeToDialog(phone: Phone): boolean {
  const dialog = phone.dialog.open
  if (!dialog) return false
  phone.dialog.open = null
  const agree = dialog.buttons.findIndex((b) => !b.cancel)
  dialog.choose(agree >= 0 ? agree : dialog.buttons.length ? 0 : -1)
  return true
}

/** The part of a kit control that takes the press or the text: a labelled field or switch puts its testID on the box around them. */
async function within(control: Locator, inner: string): Promise<Locator> {
  if (await control.evaluate((el, selector) => el.matches(selector), inner)) return control
  const part = control.locator(inner).first()
  return (await part.count()) ? part : control
}
const PRESSABLE = 'button, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="link"], input[type="checkbox"]'
const FIELD = "input, textarea"

/** What the screens in front show: texts, icons and colors, without what is typed in fields, the toast or the tab bar. */
const SHOWN_SCRIPT = `(() => {
  const out = []
  for (const body of document.querySelectorAll('[data-testid="pv-screen-body"]:not([${COVERED}])')) {
    out.push(body.innerText)
    // Colors too: a switch, a picked chip or a checked-off row may show it in nothing else.
    for (const el of body.querySelectorAll("*")) { const c = getComputedStyle(el); out.push(c.color + c.backgroundColor + (el.getAttribute("aria-valuenow") || "")) }
  }
  return out.join("\\n")
})()`

async function shown(page: Page): Promise<string> {
  await page.evaluate(MARK_COVERED_SCRIPT).catch(() => {})
  return String(await page.evaluate(SHOWN_SCRIPT).catch(() => ""))
}

/** The screen once it has stopped moving: lists fill in a moment after it opens. */
async function settled(page: Page): Promise<string> {
  let last = await shown(page)
  for (const until = Date.now() + 1000; Date.now() < until; ) {
    await page.waitForTimeout(150)
    const now = await shown(page)
    if (now === last) return now
    last = now
  }
  return last
}

const plainRoutes = (routes: Record<string, string>) => [...new Set(Object.values(routes).filter((r) => !r.includes("[")))].sort()

/** Every screen that opens without a record's id, as shown now. */
async function shownEverywhere(phone: Phone, routes: Record<string, string>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const route of plainRoutes(routes)) {
    await phone.reset(route)
    out.set(route, await settled(phone.page))
  }
  return out
}

/** Polls until `done`, agreeing to any alert on the way (the save may wait behind one). */
async function until(phone: Phone, done: () => boolean | Promise<boolean>): Promise<boolean> {
  for (const end = Date.now() + STEP_TIMEOUT_MS; ; await phone.page.waitForTimeout(100)) {
    if (await done()) return true
    agreeToDialog(phone)
    if (Date.now() > end) return false
  }
}

/** What a planned flow compares its results with: the state before its first action, and since its last proven result. */
type Progress = { saved: SavedData; shown: string; entered: Map<string, string> }

async function runPlannedStep(phone: Phone, step: PlannedStep, routes: Record<string, string>, progress: Progress): Promise<string | null> {
  const { page } = phone
  if ("open" in step) {
    const problem = await openScreen(phone, step.open, routes)
    if (!problem) await settled(page)
    return problem
  }
  if ("expect" in step) {
    if (step.expect === "screen") return (await until(phone, async () => (await shown(page)) !== progress.shown)) ? null : "Nothing on the screen changed."
    let now = progress.saved
    const entered = step.field ? progress.entered.get(step.field) : undefined
    const kept = await until(phone, () => {
      now = savedData(phone.snap)
      return now.key !== progress.saved.key && (entered === undefined || newlyHolds(progress.saved, now, entered))
    })
    if (now.key === progress.saved.key) return "The app stored nothing: its saved data is the same as before."
    if (!kept) return `The app stored something, but not "${entered}" that was entered into "${step.field}".`
    progress.saved = now
    return null
  }
  if (agreeToDialog(phone)) await page.waitForTimeout(SETTLE_MS)
  const id = "press" in step ? step.press : step.field
  const control = await waitInFront(page, () => page.getByTestId(id))
  if (!control) return `The control with testID "${id}" isn't on the screen in front.`
  progress.shown = await shown(page)
  try {
    if ("press" in step) await (await within(control, PRESSABLE)).click({ timeout: STEP_TIMEOUT_MS })
    else {
      await (await within(control, FIELD)).fill(step.enter, { timeout: STEP_TIMEOUT_MS })
      progress.entered.set(step.field, step.enter)
    }
  } catch {
    return "press" in step ? `The control with testID "${id}" is on the screen but can't be pressed: it is disabled or covered.` : `The control with testID "${id}" doesn't take text.`
  }
  await page.waitForTimeout(SETTLE_MS)
  return null
}

async function openScreen(phone: Phone, screen: string, routes: Record<string, string>): Promise<string | null> {
  const route = routes[screen]
  if (!route) return `There is no "${screen}" screen.`
  await phone.reset(route)
  // The app only reports a pathname that differs from the one it was on.
  if (!phone.visited.length) phone.visited.push(route)
  return null
}

/** Whether a text is on the screen in front of the person. */
export const showsText = async (phone: Phone, text: string) => (await (await inFront(phone.page, phone.page.getByText(containing(text)))).count()) > 0

/** Runs one step that names what a person sees; returns a problem, or null when it worked. */
export async function runStep(phone: Phone, step: LabelStep, routes: Record<string, string>): Promise<string | null> {
  const { page } = phone
  if ("open" in step) return openScreen(phone, step.open, routes)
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
  // One saved result can be looked for on the screens afterwards. Several may undo each other (add, then delete).
  const saves = isPlannedFlow(flow) && flow.steps.filter((s) => "expect" in s && s.expect === "saved").length === 1
  const before = saves ? await traceSpan("browser", "read the screens before", () => shownEverywhere(phone, routes)) : null
  // A flow that doesn't say where it starts starts where the app opens.
  if (!("open" in (flow.steps[0] ?? {}))) await phone.reset("/")
  await settled(phone.page)
  const progress: Progress = { saved: savedData(phone.snap), shown: "", entered: new Map() }
  for (const [i, step] of flow.steps.entries()) {
    const problem = await traceSpan("browser", describeStep(step), async (span) => {
      const failed = isPlannedStep(step) ? await runPlannedStep(phone, step, routes, progress) : await runStep(phone, step, routes)
      if (failed) span.set({ status: "error", error: failed })
      return failed
    })
    if (problem || crashes.length) {
      const why = crashes.length ? `The app crashed: ${crashes[0]}` : problem!
      return { flow: flow.name, ok: false, failedStep: i + 1, problem: `Step ${i + 1} (${describeStep(step)}): ${why}`, screen: await outline(phone), screens: screensVisited(phone, routes) }
    }
  }
  if (!before) return { flow: flow.name, ok: true }
  const visited = screensVisited(phone, routes)
  // A result that only shows on a record's own screen can't be looked for: that screen can't be opened by itself.
  if (routes[visited.at(-1) ?? ""]?.includes("[")) return { flow: flow.name, ok: true }
  const screen = await outline(phone)
  const showsIt = await traceSpan("browser", "read the screens after", async () => {
    for (const [route, was] of before) {
      await phone.reset(route)
      if ((await settled(phone.page)) !== was || (await until(phone, async () => (await shown(phone.page)) !== was))) return true
    }
    return false
  })
  if (showsIt) return { flow: flow.name, ok: true }
  return {
    flow: flow.name,
    ok: false,
    failedStep: flow.steps.length,
    problem: "The app saved the change, but every one of its screens looks exactly as it did before, so nobody can see it.",
    screen,
    screens: visited,
  }
}

/** The flows that say something about this code: planned ones whose every control is still in it. One that isn't was written for a screen since rebuilt or changed. */
export const playableFlows = (flows: UserFlow[], files: Record<string, string>): UserFlow[] => {
  const code = Object.entries(files).filter(([p]) => /^(app|components)\/.*\.tsx$/.test(p)).map(([, c]) => c).join("\n")
  return flows.filter((f) => isPlannedFlow(f) && flowControls([f]).every((c) => namesControl(code, c.id)))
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
