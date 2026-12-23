// Starts a Tendril app build on GitHub Actions (.github/workflows/tendril-app.yml) for the approved packages. The workflow
// builds and uploads the app, then calls POST /api/native-releases/callback.

import { failStaleBuilds, finishBuild, lastBuildStartedAt, startBuild } from "./releases"
import { tendrilAppVersion } from "@/lib/device/tendril-app"

const DAY_MS = 24 * 60 * 60 * 1000
const CHECK_EVERY_MS = 60 * 60 * 1000
/** A build takes about 20 minutes; one with no report after this has died. */
const STALE_BUILD_MS = 3 * 60 * 60 * 1000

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

/**
 * What the hourly check does: gives up on a build that never reported, and starts one if the last was over a day ago.
 * A package asked for in the morning and another in the evening ride the same app. The pace comes from the database,
 * so a restart doesn't start a second build the same day.
 */
export async function releaseTick(now = Date.now()): Promise<void> {
  await failStaleBuilds(STALE_BUILD_MS)
  const last = await lastBuildStartedAt()
  if (last && now - last.getTime() < DAY_MS) return
  await dispatchRelease()
}

export function startReleaseScheduler() {
  if (!dispatchConfigured()) return
  const run = () => releaseTick().catch((e) => console.error("the Tendril app release check failed", e))
  setInterval(run, CHECK_EVERY_MS).unref()
}
