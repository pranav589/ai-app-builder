// Responsive baseline: opens every screen of the saved apps in Chromium at each phone profile (the same check the
// build's responsive gate runs) and counts overflow, clipping and under-bar problems per profile. Free: no model calls.
// Run it before and after a kit or prompt change to see what moved.
//
// Usage:
//   node --env-file=.env --import tsx scripts/eval-responsive.ts [--runs 10]
// Apps: eval/fixtures/*.json plus every app in the last N eval/runs/apps-* directories (default 10).

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"

import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppPlan } from "@app/shared/agent/types"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { withCurrentPlatform } from "@/lib/agent/verify-glue"
import { measureResponsive, type Issue } from "@/lib/verify/gates/responsive"
import { workspaceFromDoc } from "@/lib/verify/workspace"

process.env.RESPONSIVE_GATE = "on"

type Saved = { plan: AppPlan | null; doc: AppDoc; prompt?: { id: string } }

const args = process.argv.slice(2)
const runsToRead = Number(args[args.indexOf("--runs") + 1]) || 10
const evalDir = path.join(process.cwd(), "eval")

function apps(): { name: string; saved: Saved }[] {
  const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Saved
  const fixtures = path.join(evalDir, "fixtures")
  const found = readdirSync(fixtures).filter((f) => f.endsWith(".json")).map((f) => ({ name: `fixture/${f.slice(0, -5)}`, saved: read(path.join(fixtures, f)) }))
  const runsDir = path.join(evalDir, "runs")
  const runs = existsSync(runsDir) ? readdirSync(runsDir).filter((d) => d.startsWith("apps-")).sort().slice(-runsToRead) : []
  for (const run of runs) {
    for (const f of readdirSync(path.join(runsDir, run)).filter((x) => x.endsWith(".json"))) found.push({ name: `${run}/${f.slice(0, -5)}`, saved: read(path.join(runsDir, run, f)) })
  }
  return found
}

const tally = new Map<string, Record<Issue["code"], number>>()
const count = (issues: Issue[]) => {
  // One count per distinct problem on a screen at each profile, so a repeated row in a list is one finding.
  const seen = new Set<string>()
  for (const i of issues) {
    const key = `${i.profile}|${i.screen}|${i.code}|${i.text}`
    if (seen.has(key)) continue
    seen.add(key)
    const row = tally.get(i.profile) ?? { overflow: 0, clipped: 0, under_bar: 0, overlap: 0, broken_word: 0, under_fab: 0, tab_bar: 0 }
    row[i.code]++
    tally.set(i.profile, row)
  }
  return seen.size
}

async function main() {
  const list = apps()
  console.log(`${list.length} app(s)\n`)
  let checked = 0
  for (const { name, saved } of list) {
    const manifest = ensureManifest(saved.doc, saved.plan)
    if (!manifest) {
      console.log(`- ${name.padEnd(48)} skipped: no manifest`)
      continue
    }
    const ws = withCurrentPlatform(workspaceFromDoc({ ...saved.doc, manifest }))
    const r = await measureResponsive(ws)
    if (!r) {
      console.error("No browser available: set CHROMIUM_PATH, or install Chromium (npx playwright-core install chromium).")
      process.exit(1)
    }
    checked++
    const problems = count(r.issues)
    console.log(`${problems ? "✗" : "✓"} ${name.padEnd(48)} ${problems ? `${problems} problem(s)` : "clean"}${r.skipped ? " (ran out of time)" : ""}`)
  }
  console.log(`\nChecked ${checked} app(s). Problems per phone profile:`)
  for (const [profile, row] of tally) console.log(`  ${profile.padEnd(48)} overflow ${row.overflow}  clipped ${row.clipped}  under-bar ${row.under_bar}  overlap ${row.overlap}  broken-word ${row.broken_word}  under-fab ${row.under_fab}`)
  if (!tally.size) console.log("  none")
}

void main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
