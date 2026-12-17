// What the person has allowed a previewed app to do. Kept per app in the browser, as a phone keeps it per install, so a
// reload or restart doesn't silently switch its reminders off. "Reset app data" is the uninstall.

const key = (appId: string) => `tendril:preview-permissions:${appId}`

function read(appId: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key(appId)) ?? "[]")
    return Array.isArray(stored) ? stored.filter((p): p is string => typeof p === "string") : []
  } catch {
    return []
  }
}

export const isPermissionAllowed = (appId: string, what: string) => read(appId).includes(what)

export function allowPermission(appId: string, what: string) {
  try {
    localStorage.setItem(key(appId), JSON.stringify([...new Set([...read(appId), what])]))
  } catch {
    // Storage is blocked or full: it is asked again after a reload.
  }
}

export function forgetPermissions(appId: string) {
  try {
    localStorage.removeItem(key(appId))
  } catch {
    // Nothing was stored.
  }
}
