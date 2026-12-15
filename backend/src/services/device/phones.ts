// The phones that have a project open, through the device entry's own socket (live-entry.ts). It carries what Fast
// Refresh can't deliver, and stays connected (or reconnects) when the project's Metro stops or this server restarts.

import { parseDevice } from "./errors"
import type { PhoneInfo } from "@app/shared/preview/device-info"

export type PhoneMessage = { type: "reload" } | { type: "build"; id: string; live: boolean }

/** `devHost`: the host the phone reached this server at, set only when it runs the live preview's development bundle. */
type Phone = { send: (message: PhoneMessage) => void; devHost?: string; info?: PhoneInfo }

const phones = new Map<string, Set<Phone>>()

export function subscribe(projectId: string, phone: Phone): () => void {
  const set = phones.get(projectId) ?? new Set()
  set.add(phone)
  phones.set(projectId, set)
  return () => {
    set.delete(phone)
    if (!set.size) phones.delete(projectId)
  }
}

/** "reload": load the app again (only a development app can). "build": production build `id` landed; `live` says the
 *  project has a live preview, so a phone on that one needs nothing. */
export function notifyPhones(projectId: string, message: PhoneMessage) {
  for (const { send } of phones.get(projectId) ?? []) send(message)
}

/** The host a phone on the live preview's bundle reached this server at; undefined when no such phone is connected. */
export function devPhoneHost(projectId: string): string | undefined {
  for (const { devHost } of phones.get(projectId) ?? []) if (devHost) return devHost
  return undefined
}

const inset = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 200 ? Math.round(v) : null)

/** The phone's own description of itself (its first message on the socket), or null when it isn't one. */
export function parsePhoneInfo(raw: unknown): PhoneInfo | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const device = parseDevice(r)
  const insets = r.insets as Record<string, unknown> | undefined
  const top = inset(insets?.top)
  const bottom = inset(insets?.bottom)
  if (!device || (r.platform !== "ios" && r.platform !== "android") || top === null || bottom === null) return null
  return { ...device, platform: r.platform, insets: { top, bottom } }
}

/** The most recently connected phone that described itself, for the preview's "your phone" size. */
export function connectedPhone(projectId: string): PhoneInfo | null {
  let latest: PhoneInfo | null = null
  for (const { info } of phones.get(projectId) ?? []) if (info) latest = info
  return latest
}
