// Who is waiting for a live preview slot (hot.ts), first come first served. In memory, like the Metros it is for: after
// a restart, open dialogs rejoin with their next status request.

import type { BuildPlatform } from "@app/shared/api-types"
import { isProjectOpen } from "../http/project-events"
import { devPhoneHost } from "./phones"

export type Waiter = { projectId: string; reqHost?: string; platform: BuildPlatform }

// The QR dialog asks for its status every 10 s while it waits, but browsers slow a hidden tab's timers to one a minute.
const PRESENT_MS = 90_000

const line = new Map<string, Waiter & { seenAt: number }>()

/** Joins the line, or says "still here" while keeping the place. */
export function joinQueue(waiter: Waiter) {
  line.set(waiter.projectId, { ...waiter, seenAt: Date.now() })
}

export const leaveQueue = (projectId: string) => void line.delete(projectId)

/** The projects still waiting: one whose dialog went away leaves, unless its page is open and a phone is waiting for the update itself. */
function present(): Waiter[] {
  for (const [id, w] of line) if (Date.now() - w.seenAt > PRESENT_MS && !(isProjectOpen(id) && devPhoneHost(id))) line.delete(id)
  return [...line.values()]
}

export const nextInLine = (): Waiter | undefined => present()[0]

/** 1 for the next in line; null when the project isn't waiting. */
export function queuePosition(projectId: string): number | null {
  const i = present().findIndex((w) => w.projectId === projectId)
  return i < 0 ? null : i + 1
}
