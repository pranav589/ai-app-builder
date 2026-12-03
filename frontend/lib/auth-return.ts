const KEY = "auth-return"

/** Remembers the page to come back to: Google sign-in leaves the app and returns to a fixed callback URL. */
export function rememberAuthReturnPath() {
  try {
    sessionStorage.setItem(KEY, window.location.pathname + window.location.search)
  } catch {
    // Private mode: they land on the home page instead.
  }
}

/** The remembered page, only if it is a path on this site (never an address someone could plant). */
export function takeAuthReturnPath(): string {
  try {
    const path = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
    if (path && path.startsWith("/") && !path.startsWith("//")) return path
  } catch {
    // fall through
  }
  return "/"
}
