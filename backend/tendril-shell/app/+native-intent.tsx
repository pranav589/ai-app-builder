import { router } from "expo-router"

import { host } from "@/lib/host"
import { openProject } from "@/lib/open"

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The project address a link carries, in full when the link has it, else from the recent list by the project's id. */
function linkedProject(decoded: string): string | null {
  const full = decoded.match(/(?:https?|exp):\/\/[^\s?#&]+\/api\/device\/[^/?#&\s]+\/manifest/)
  if (full) return full[0]
  const id = decoded.match(/\/api\/device\/([^/?#&\s]+)\/manifest/)?.[1]
  if (!id) return null
  const recent = host?.recentApps().filter((app) => app.url.includes(`/api/device/${id}/`)) ?? []
  return recent.sort((a, b) => b.timestamp - a.timestamp)[0]?.url ?? null
}

/** Expo Router hands over the link that started the app, then the same link again as a new one. */
let handled = ""

/**
 * A link that opens a project (tendril://?__expo_url=…) can start the app on this home screen instead: the launcher opens
 * the home screen first, and Expo Router then takes the link as one of its own pages and shows "Unmatched Route".
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  // The launcher's link carries the project's address encoded, in its __expo_url.
  const decoded = safeDecode(path)
  if (!decoded.includes("/api/device/")) return path
  if (decoded === handled) return "/"
  handled = decoded
  const url = linkedProject(decoded)
  if (url) void openProject(url, () => router.push("/settings"))
  return "/"
}
