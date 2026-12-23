// The Tendril app (services/device/tendril-app.ts), which phones use for projects Expo Go can't run.
//   npm run tendril-app                     writes the Expo project to .device/tendril-app (or --out <dir>) and installs it
//   npm run tendril-app -- --build          also builds it on Expo, in the tendril-app organization (needs the eas CLI, signed in)
//   npm run tendril-app -- --upload <apk>   makes a build the one people download (raise TENDRIL_APP.version first)
//   TENDRIL_RELEASED_PACKAGES='{"pkg":{"version":"1.0.0","since":6}}' adds those packages (and their version) to what is written or uploaded:
//                                           how the release workflow builds the app an approved native package rides in (services/native-releases)
//   npm run tendril-app -- --publish-shell  makes tendril-shell/ the home screen of every installed Tendril app (no new APK)
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"

import type { ReleasedPackages } from "@app/shared/app-project/native-catalog"
import { DEVICE_ROOT } from "@/lib/device/export"
import { setReleasedPackages } from "@/lib/native-releases/catalog"
import { TENDRIL_APP, tendrilAppConfig, tendrilAppKey, tendrilAppMetaKey, tendrilAppVersion } from "@/lib/device/tendril-app"
import { putRelease } from "@/lib/storage"
import { publishShell } from "@/lib/device/tendril-shell"

const SOURCE_DIR = path.resolve(process.cwd(), "tendril-app")

function generate(dir: string) {
  if (!fs.existsSync(path.join(SOURCE_DIR, "google-services.json")))
    throw new Error(`Put google-services.json in ${SOURCE_DIR} first: Firebase console > Tendril's project > Android app ${TENDRIL_APP.package}.`)
  fs.mkdirSync(dir, { recursive: true })
  // EAS skips its own prebuild when an android/ folder exists, and builds that stale one (a local build left one behind: Gradle then failed with "Projects for build ':' have not been registered yet").
  fs.rmSync(path.join(dir, "android"), { recursive: true, force: true })
  fs.cpSync(SOURCE_DIR, dir, { recursive: true })
  for (const [file, content] of Object.entries(tendrilAppConfig())) fs.writeFileSync(path.join(dir, file), content)
  execFileSync("npm", ["install"], { cwd: dir, stdio: "inherit", shell: process.platform === "win32" })
  console.log(`\nTendril app ${tendrilAppVersion()} is in ${dir}\nIts home screen is loaded from ${JSON.parse(fs.readFileSync(path.join(dir, "app.json"), "utf8")).expo.extra.tendrilShellUrl}`)
}

function build(dir: string) {
  // The folder is inside this repo: left to itself EAS uploads the whole repo, without the folder (.device is ignored).
  const env = { ...process.env, EAS_NO_VCS: "1", EAS_PROJECT_ROOT: dir }
  execFileSync("eas", ["build", "--platform", "android", "--profile", "preview", "--non-interactive", "--no-wait"], { cwd: dir, env, stdio: "inherit", shell: process.platform === "win32" })
}

async function upload(apk: string) {
  const bytes = fs.readFileSync(apk)
  await putRelease(tendrilAppKey(), bytes, "application/vnd.android.package-archive")
  await putRelease(tendrilAppMetaKey(), Buffer.from(JSON.stringify({ sha256: createHash("sha256").update(bytes).digest("hex") })), "application/json")
  console.log(`Uploaded as ${tendrilAppKey()}; GET /api/device/tendril-app serves it, and /latest tells installed apps to update.`)
}

if (process.env.TENDRIL_RELEASED_PACKAGES) setReleasedPackages(JSON.parse(process.env.TENDRIL_RELEASED_PACKAGES) as ReleasedPackages)

const { values } = parseArgs({ options: { out: { type: "string" }, build: { type: "boolean" }, upload: { type: "string" }, "publish-shell": { type: "boolean" } } })
try {
  if (values.upload) await upload(values.upload)
  else if (values["publish-shell"]) console.log(`Published the home screen at ${await publishShell()}; GET /api/device/tendril-shell/manifest serves it.`)
  else {
    const dir = path.resolve(values.out ?? path.join(DEVICE_ROOT, "tendril-app"))
    generate(dir)
    if (values.build) build(dir)
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
}
