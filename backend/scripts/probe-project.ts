// A minimal project that imports the given packages, to open in a Tendril app on an emulator (the release workflow does
// this before it uploads a build): it logs TENDRIL_PROBE_OK once every import loaded, TENDRIL_PROBE_FAILED otherwise.
//   npm run probe-project -- <dir> <package> [<package> ...]
//   npm run probe-project -- <dir> --released     every package added to the Tendril app since its catalog (what a release workflow checks)
// Versions are the Tendril app's own (services/device/tendril-app.ts), so the project resolves what the app was built with.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { loadReleasedFromEnv, releasedPackages } from "@/lib/native-releases/catalog"
import { tendrilAppConfig } from "@/lib/device/tendril-app"

loadReleasedFromEnv()
const [dir, ...asked] = process.argv.slice(2)
const packages = asked[0] === "--released" ? Object.keys(releasedPackages()) : asked
if (!dir || !packages.length) {
  console.error("Usage: npm run probe-project -- <dir> <package> [<package> ...]")
  process.exit(1)
}

const versions = (JSON.parse(tendrilAppConfig()["package.json"]) as { dependencies: Record<string, string> }).dependencies
const missing = packages.filter((p) => !(p in versions))
if (missing.length) {
  console.error(`The Tendril app has no version for ${missing.join(", ")}.`)
  process.exit(1)
}

const entry = `import { registerRootComponent } from "expo"
import { createElement } from "react"
import { Text, View } from "react-native"

const results = []
${packages.map((p) => `try { require(${JSON.stringify(p)}); results.push(${JSON.stringify(`${p}: loaded`)}) } catch (e) { results.push(${JSON.stringify(`${p}: failed `)} + (e && e.message)) }`).join("\n")}
const failed = results.filter((r) => r.includes(": failed"))
console.log(failed.length ? "TENDRIL_PROBE_FAILED " + failed.join(" | ") : "TENDRIL_PROBE_OK")

registerRootComponent(() => createElement(View, { style: { flex: 1, justifyContent: "center", padding: 24 } }, createElement(Text, null, results.join("\\n"))))
`

fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, "index.js"), entry)
fs.writeFileSync(path.join(dir, "app.json"), JSON.stringify({ expo: { name: "probe", slug: "probe", version: "1.0.0", platforms: ["android"] } }))
fs.writeFileSync(
  path.join(dir, "package.json"),
  JSON.stringify({ name: "probe", private: true, main: "index.js", dependencies: Object.fromEntries(["expo", "react", "react-native", ...packages].map((n) => [n, versions[n]])) })
)
// npm installs the packages' peers itself (the Nitro modules, for one).
execFileSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir, stdio: "inherit", shell: process.platform === "win32" })
console.log(`Probe project for ${packages.join(", ")} is in ${dir}`)
