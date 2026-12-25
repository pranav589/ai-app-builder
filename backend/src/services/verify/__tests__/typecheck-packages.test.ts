import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

// Set before the type checker's worker starts, which reads it from its environment.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-types-"))
process.env.PACKAGES_ROOT = root

const { typecheckGate } = await import("@/lib/verify/gates/typecheck")
const { platformFiles } = await import("@/lib/app-project/templates")
const { fallbackThemes } = await import("@app/shared/app-runtime/theme")
const { normalizeDataModel } = await import("@app/shared/app-runtime/data-model")

const plan = {
  appName: "Test App",
  summary: "A test app.",
  targetUsers: "Testers.",
  coreFeatures: ["x"],
  navigation: "A single tab.",
  design: { style: "Clean", primaryColor: "#4f46e5", accentColor: "#f59e0b", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111111", cornerRadius: "soft" as const, typography: "System" },
  screens: [{ id: "home", name: "Home", purpose: "Show", keyElements: [], navigatesTo: [], presentation: "tab" as const }],
}

function write(rel: string, content: string) {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

// A package that ships its types, and one that ships none (given a stub, as packages.service does).
write("typed@1.0.0/node_modules/typed/package.json", JSON.stringify({ name: "typed", version: "1.0.0", types: "index.d.ts" }))
write("typed@1.0.0/node_modules/typed/index.d.ts", "export declare function double(n: number): number\n")
write("plain@2.0.0/node_modules/plain/package.json", JSON.stringify({ name: "plain", version: "2.0.0", main: "index.js" }))
write("plain@2.0.0/node_modules/plain/index.js", "module.exports = {}\n")
write("plain@2.0.0/stubs.d.ts", 'declare module "plain"\ndeclare module "plain/*"\n')

const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, normalizeDataModel({ collections: [], settings: {}, user: { name: "A", email: "a@b.c" } }, "h"))
const screen = (body: string) => `import { Text } from "react-native"\n${body}\nexport default function Home() {\n  return <Text>x</Text>\n}\n`
const check = (code: string, packages?: Record<string, string>) => typecheckGate({ files: { ...files, "app/home.tsx": screen(code) }, packages }, ["app/home.tsx"], "pkg-types")
const errors = (r: Awaited<ReturnType<typeof check>>) => r.diagnostics.filter((d) => d.severity === "error")

afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe("type checking an added package", () => {
  const packages = { typed: "1.0.0", plain: "2.0.0" }

  it("types imports from a package that ships types", async () => {
    expect(errors(await check('import { double } from "typed"\nconst n: number = double(2)', packages))).toEqual([])
    expect(errors(await check('import { double } from "typed"\nconst n: string = double(2)', packages)).map((d) => d.code)).toContain("TS2322")
  })

  it("accepts a package with no types through its stub, including subpaths", async () => {
    expect(errors(await check('import plain from "plain"\nimport sub from "plain/sub"\nconsole.log(plain, sub)', packages))).toEqual([])
  })

  it("still rejects a package that was never added", async () => {
    expect(errors(await check('import { double } from "typed"\nconsole.log(double)')).map((d) => d.code)).toContain("TS2307")
  })
})
