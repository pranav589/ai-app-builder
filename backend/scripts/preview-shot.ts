// Renders one screen file in the real preview runtime at an iOS and an Android phone and saves a PNG of each, so the
// two can be looked at side by side (or diffed against a real device).
// Usage: npx tsx scripts/preview-shot.ts <screen.tsx> <out-prefix> [--pull | --focus | --tabs]
//   --pull   drags the list down from its top and shoots mid-pull (pull to refresh)
//   --focus  taps the first text field and types, so the simulated keyboard is up
//   --tabs   puts the screen in the first of two bottom tabs, scrolled to its end
import { mkdirSync, readFileSync } from "node:fs"
import path from "node:path"

import { openPreview, screenWorkspace } from "./preview-page"

const [file, prefix, flag] = process.argv.slice(2)
if (!file || !prefix) throw new Error("Usage: npx tsx scripts/preview-shot.ts <screen.tsx> <out-prefix> [--pull | --focus | --tabs]")

async function shoot(platform: "ios" | "android") {
  const { ws, screen } = screenWorkspace(readFileSync(file, "utf8"), flag === "--tabs")
  const { page, browser, profile } = await openPreview(ws, screen, platform)
  if (flag === "--pull") {
    // Start inside the list: a screen's fixed header sits above it and does not pull.
    const list = await page.evaluate(`(() => { const h = [...document.querySelectorAll("div")].find((d) => d.style.display === "contents"); return h?.firstElementChild?.getBoundingClientRect().top ?? 200 })()`) as number
    await page.mouse.move(profile.width / 2, list + 20)
    await page.mouse.down()
    for (let y = list + 20; y <= list + 180; y += 20) await page.mouse.move(profile.width / 2, y)
    await page.waitForTimeout(300)
  }
  if (flag === "--focus") {
    await page.click("input, textarea")
    await page.keyboard.type("Run", { delay: 20 })
    await page.waitForTimeout(500)
  }
  if (flag === "--tabs") {
    await page.evaluate(`document.querySelectorAll("div").forEach((d) => { if (d.scrollHeight > d.clientHeight + 40 && getComputedStyle(d).overflowY === "auto") d.scrollTop = d.scrollHeight })`)
    await page.waitForTimeout(300)
  }
  const out = `${prefix}-${platform}.png`
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
  await page.screenshot({ path: out })
  console.log("wrote", out)
  await browser.close()
}

await shoot("ios")
await shoot("android")
