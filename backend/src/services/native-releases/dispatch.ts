// Starts a Tendril app build on GitHub Actions (.github/workflows/tendril-app.yml) for the approved packages. The workflow
// builds and uploads the app, then calls POST /api/native-releases/callback.

import { startBuild, finishBuild } from "./releases"
import { tendrilAppVersion } from "@/lib/device/tendril-app"

const DAY_MS = 24 * 60 * 60 * 1000
const CHECK_EVERY_MS = 60 * 60 * 1000

export const dispatchConfigured = () => Boolean(process.env.GITHUB_RELEASE_TOKEN && process.env.GITHUB_RELEASE_REPO)

/** True when a build was started. */
export async function dispatchRelease(): Promise<boolean> {
  if (!dispatchConfigured()) throw new Error("GITHUB_RELEASE_TOKEN and GITHUB_RELEASE_REPO (owner/name) are not set.")
  const build = await startBuild(tendrilAppVersion() + 1)
  if (!build) return false
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_RELEASE_REPO}/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GITHUB_RELEASE_TOKEN}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
    body: JSON.stringify({ event_type: "tendril-app-release", client_payload: { since: build.since, packages: JSON.stringify(build.packages) } }),
  })
  if (!res.ok) {
    await finishBuild(build.since, false)
    throw new Error(`GitHub refused the build request (${res.status}).`)
  }
  return true
}

/** At most one build a day: a package asked for in the morning and another in the evening ride the same app. */
let lastDispatchAt = 0
export function startReleaseScheduler() {
  if (!dispatchConfigured()) return
  const run = () => {
    if (Date.now() - lastDispatchAt < DAY_MS) return
    dispatchRelease().then(
      (started) => started && (lastDispatchAt = Date.now()),
      (e) => console.error("starting a Tendril app release failed", e)
    )
  }
  setInterval(run, CHECK_EVERY_MS).unref()
}
