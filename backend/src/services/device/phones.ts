// The phones that have a project open, through the device entry's own socket (live-entry.ts). It carries what Fast
// Refresh can't deliver, and stays connected (or reconnects) when the project's Metro stops or this server restarts.

export type PhoneMessage = { type: "reload" } | { type: "build"; id: string; live: boolean }

/** `devHost`: the host the phone reached this server at, set only when it runs the live preview's development bundle. */
type Phone = { send: (message: PhoneMessage) => void; devHost?: string }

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
