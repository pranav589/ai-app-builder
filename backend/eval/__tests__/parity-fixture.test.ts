import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { KIT_EXPORTS } from "@/lib/app-project/platform-kits"
import { baseWorkspace } from "../../src/services/app-project/__tests__/test-workspace"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { renderGate } from "@/lib/verify/gates/render"
import { policyGate } from "@/lib/verify/gates/policy"

const fixture = readFileSync(join(__dirname, "../fixtures/parity-home.tsx.txt"), "utf8")
// The kit's components: the exports that are neither a type nor a constant. ListScreen draws rows, not looks, so it has no tile here.
const NOT_COMPONENTS = /Props$|^(IconName|Tone|Space|Tokens|Layout|TypeStyle|Styled|TypeSpec|AppStyle|Radius|Gradient|ScreenBackdrop|ListScreen)$|^[A-Z_]+$|Context$/
const COMPONENTS = KIT_EXPORTS.filter((n) => /^[A-Z]/.test(n) && !NOT_COMPONENTS.test(n))

describe("parity fixture", () => {
  it("uses every kit component, so a new one cannot ship without a look to compare", () => {
    const unused = COMPONENTS.filter((n) => !new RegExp(`<${n}[\\s>/]`).test(fixture))
    expect(unused).toEqual([])
  })

  it("type-checks, passes policy and mounts", async () => {
    const ws = baseWorkspace(`import ParityHome from "@/components/ParityHome"\nexport default function Home() {\n  return <ParityHome />\n}\n`)
    ws.files["components/ParityHome.tsx"] = fixture
    expect((await typecheckGate(ws, undefined, "parity-fixture")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect(policyGate(ws, ["app/home.tsx", "components/ParityHome.tsx"]).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 30000)
})
