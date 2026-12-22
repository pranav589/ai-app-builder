// Draws the parity fixture in the preview (Chromium, sized like the attached Android emulator) and in Expo Go on the
// emulator, and reports where each text and labelled control sits in both, in dp. A difference over 4 dp is a place where
// the preview does not look like the phone. See docs/parity-checklist.md.
// Usage: npx tsx scripts/parity.ts [out-dir]      (emulator booted, npm run device:deps done)
import { mkdirSync, readFileSync } from "node:fs"
import path from "node:path"

import { exportExpoProject } from "../src/services/device/export"
import { openPreview, screenWorkspace } from "./preview-page"
import { adb, emulatorProfile, openInExpoGo, screenshot, stopMetro, screenBoxes, type Box } from "./parity-device"

const OUT = path.resolve(process.argv[2] ?? "parity-out")
const LIMIT = 4
const FIXTURE = readFileSync(path.join(import.meta.dirname, "../eval/fixtures/parity-home.tsx.txt"), "utf8")
const HOME = `import ParityHome from "@/components/ParityHome"\nexport default function Home() {\n  return <ParityHome />\n}\n`

/** The same labels, from the preview's DOM: text nodes and aria-labelled controls, in CSS px (= dp). */
const BROWSER_BOXES = `(() => {
  const out = []
  // Only what is on screen: the phone's dump lists nothing else.
  const add = (label, r) => label && r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && out.push({ label: label.trim(), x: r.left, y: r.top, w: r.width, h: r.height })
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const range = document.createRange()
    range.selectNodeContents(n)
    add(n.textContent ?? "", range.getBoundingClientRect())
  }
  document.querySelectorAll("[aria-label]").forEach((el) => add(el.getAttribute("aria-label") ?? "", el.getBoundingClientRect()))
  return out
})()`

// Only where a box starts: the phone reports a text's whole view (and clips it at a bar over it), the browser only the glyphs.
type Row = { label: string; dx: number; dy: number }

/** Labels both sides drew, paired in reading order so a label that appears twice matches its own twin. */
function compare(preview: Box[], phone: Box[]): { rows: Row[]; onlyPreview: string[]; onlyPhone: string[] } {
  const byLabel = (boxes: Box[]) => {
    const m = new Map<string, Box[]>()
    for (const b of [...boxes].sort((a, c) => a.y - c.y || a.x - c.x)) m.set(b.label, [...(m.get(b.label) ?? []), b])
    return m
  }
  const a = byLabel(preview)
  const b = byLabel(phone)
  const rows: Row[] = []
  for (const [label, boxes] of a) {
    const twins = b.get(label) ?? []
    boxes.forEach((p, i) => twins[i] && rows.push({ label, dx: twins[i].x - p.x, dy: twins[i].y - p.y }))
  }
  const missing = (from: Map<string, Box[]>, other: Map<string, Box[]>) => [...from].filter(([l, boxes]) => (other.get(l)?.length ?? 0) < boxes.length).map(([l]) => l)
  return { rows, onlyPreview: missing(a, b), onlyPhone: missing(b, a) }
}

const median = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)] ?? 0

/** Expo Go takes a while to run the bundle after Metro has built it: look until a label of the screen is there. */
async function untilDrawn(dpi: number, expected: Box[]): Promise<Box[]> {
  const labels = new Set(expected.map((b) => b.label))
  for (let i = 0; i < 40; i++) {
    const boxes = await screenBoxes(dpi)
    if (boxes.some((b) => labels.has(b.label))) {
      await new Promise((r) => setTimeout(r, 1500)) // entry animations settle
      return screenBoxes(dpi)
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error("The app never drew any of the fixture's text on the emulator; see the screenshot")
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  const profile = await emulatorProfile()
  console.log(`Emulator: ${profile.width}×${profile.height} dp, status bar ${profile.insets.top}, navigation bar ${profile.insets.bottom}`)

  // In the tabs the app really has: the compiled layout is part of what the two should draw alike.
  const { ws, screen } = screenWorkspace(HOME, true)
  const files: Record<string, string> = { ...ws.files, "components/ParityHome.tsx": FIXTURE }
  const preview = await openPreview({ ...ws, files }, screen, "android", profile)
  const previewBoxes = (await preview.page.evaluate(BROWSER_BOXES)) as Box[]
  await preview.page.screenshot({ path: path.join(OUT, "preview.png") })
  await preview.browser.close()

  const dir = exportExpoProject("parity", files)
  const metro = await openInExpoGo(dir, (l) => console.log("  metro:", l))
  try {
    const dpi = Number(/Physical density: (\d+)/.exec(await adb("shell", "wm", "density"))?.[1])
    const phoneBoxes = await untilDrawn(dpi, previewBoxes)
    await screenshot(path.join(OUT, "phone.png"))
    const { rows, onlyPreview, onlyPhone } = compare(previewBoxes, phoneBoxes)
    // A shift every element shares is how the two frames are placed, not a difference in how they draw.
    const frameDy = median(rows.map((r) => r.dy))
    const off = rows.filter((r) => [Math.abs(r.dx), Math.abs(r.dy - frameDy)].some((v) => v > LIMIT))
    console.log(`\n${rows.length} labels on both, ${off.length} more than ${LIMIT} dp apart (every label sits ${frameDy.toFixed(1)} dp lower on the phone than in the preview; that much is not counted):`)
    for (const r of off) console.log(`  ${r.label.slice(0, 40).padEnd(40)} dx ${r.dx.toFixed(1)}  dy ${(r.dy - frameDy).toFixed(1)}`)
    if (onlyPreview.length) console.log(`\nOnly in the preview: ${onlyPreview.join(" | ")}`)
    if (onlyPhone.length) console.log(`\nOnly on the phone: ${onlyPhone.join(" | ")}`)
    console.log(`\nScreenshots: ${OUT}`)
  } finally {
    stopMetro(metro)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
