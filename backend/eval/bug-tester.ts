// The hands of a hidden bug check (eval/bugs.ts): plays steps on an app as a person would and reads what is on screen.

import { DEVICES } from "@app/shared/preview/devices"
import type { LabelStep } from "@app/shared/agent/types"
import { describeStep } from "@app/shared/agent/flows"
import type { Workspace } from "@app/shared/verify/types"
import { runStep } from "@/lib/verify/flows"
import { getBrowser, openPhone, phoneSlot, type Phone } from "@/lib/verify/gates/responsive"

const PROFILE = DEVICES.find((d) => d.id === "iphone-16") ?? DEVICES[0]
/** Screens underneath stay mounted; runStep marks them, so reading skips them too. */
const COVERED = "[data-pv-covered]"

export type BugTester = {
  do: (...steps: LabelStep[]) => Promise<void>
  /** Everything readable on the screen in front, one line per text. */
  text: () => Promise<string>
  /** Whether the checkbox whose label holds `label` is ticked. */
  isChecked: (label: string) => Promise<boolean>
  /** The amount of money in the smallest part of the screen that also shows `label`. */
  amountBeside: (label: string) => Promise<string>
}

function testerFor(phone: Phone, routes: Record<string, string>, crashes: string[]): BugTester {
  const { page } = phone
  const evaluate = async <T>(script: string) => (await page.evaluate(script)) as T
  return {
    async do(...steps) {
      for (const step of steps) {
        const problem = await runStep(phone, step, routes)
        if (crashes.length) throw new Error(`The app crashed: ${crashes[0]}`)
        if (problem) throw new Error(`${describeStep(step)}: ${problem}`)
      }
    },
    text: () =>
      evaluate<string>(`(() => { const out = []; const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        while (walk.nextNode()) { const p = walk.currentNode.parentElement; if (!p || p.closest('${COVERED}, script, style')) continue; const r = p.getBoundingClientRect(); if (r.width && r.height) out.push(walk.currentNode.textContent) }
        return out.join("\\n") })()`),
    async isChecked(label) {
      const box = page.getByRole("checkbox", { name: label }).filter({ visible: true }).first()
      return (await box.getAttribute("aria-checked", { timeout: 2500 }).catch(() => null)) === "true"
    },
    async amountBeside(label) {
      const found = await evaluate<string | null>(`(() => { const has = [...document.querySelectorAll("*")].filter((e) => !e.closest('${COVERED}') && e.textContent.includes(${JSON.stringify(label)}) && /₹/.test(e.textContent))
        const el = has.at(-1); return el ? (/₹\\s?[\\d,.]+/.exec(el.textContent) || [null])[0] : null })()`)
      if (!found) throw new Error(`No amount is shown beside "${label}".`)
      return found
    },
  }
}

/** Runs a check on a fresh copy of the app: null when it passes, else what went wrong. */
export async function tryApp(ws: Workspace, routes: Record<string, string>, check: (t: BugTester) => Promise<void>): Promise<string | null> {
  const browser = await getBrowser()
  if (!browser) throw new Error("No browser to check the app in.")
  return phoneSlot(async () => {
    const phone = await openPhone(browser, ws, PROFILE, false)
    const crashes: string[] = []
    phone.page.on("pageerror", (e) => crashes.push(e.message))
    try {
      await check(testerFor(phone, routes, crashes))
      return null
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    } finally {
      await phone.context.close().catch(() => {})
    }
  })
}
