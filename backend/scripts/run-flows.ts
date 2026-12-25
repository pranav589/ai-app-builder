// Plays user flows on a saved app (an eval/runs/*.json file), with no model calls: for trying flows by hand and for
// checking the flow runner (services/verify/flows.ts) against real generated code.
//
//   node --env-file=.env --import tsx scripts/run-flows.ts <app.json> <flows.json>
//
// flows.json is a list of { name, steps } (the shape of AppPlan.flows); without it, the app's own plan flows are used.

import fs from "node:fs"

import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppPlan, UserFlow } from "@app/shared/agent/types"
import { routesOf, runFlows } from "../src/services/verify/flows"
import { workspaceFromDoc } from "../src/services/verify/workspace"

const [appFile, flowsFile] = process.argv.slice(2)
if (!appFile) throw new Error("usage: run-flows.ts <app.json> [flows.json]")
const saved = JSON.parse(fs.readFileSync(appFile, "utf8")) as { doc: unknown; plan?: AppPlan }
const doc = readAppDoc(saved.doc)
const flows: UserFlow[] = flowsFile ? JSON.parse(fs.readFileSync(flowsFile, "utf8")) : (saved.plan?.flows ?? [])

const t0 = Date.now()
const results = await runFlows(workspaceFromDoc(doc), flows, routesOf(doc.screens))
if (!results) throw new Error("No browser available.")
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.flow}`)
  if (!r.ok) console.log(`      ${r.problem}\n      Screens: ${r.screens?.join(" > ") || "-"}\n      On screen: ${r.screen ?? "-"}`)
}
console.log(`${results.filter((r) => r.ok).length}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
process.exit(0)
