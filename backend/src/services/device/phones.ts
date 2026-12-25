// The phones that have a project open on the runtime, through their socket (live-socket.ts, runtime/entry.ts): which
// platform's code each runs, and which revision of it (runtime/live.ts).

import { parseDevice } from "./errors"
import type { PhoneInfo } from "@app/shared/preview/device-info"
import type { RuntimePlatform } from "./runtime/build"

export type PhoneMessage = { type: "reload" } | { type: "modules"; rev: string; changed: Record<string, string>; removed: string[] }

/** `rev`: the revision the phone last said it has, or was sent since; undefined until it has loaded. */
export type Phone = { send: (message: PhoneMessage) => void; platform: RuntimePlatform; rev?: string; info?: PhoneInfo }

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

/** The project's connected phones that have loaded its code. */
export function loadedPhones(projectId: string): Phone[] {
  return [...(phones.get(projectId) ?? [])].filter((phone) => phone.rev)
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
