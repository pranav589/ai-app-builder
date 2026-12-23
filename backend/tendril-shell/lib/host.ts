import { requireOptionalNativeModule } from "expo"

export type Recent = { name: string | null; url: string; timestamp: number }

/** What the Tendril app's native side offers (backend/tendril-app/modules/tendril-host). */
type Host = {
  open(url: string): void
  goHome(): Promise<void>
  recentApps(): Recent[]
  clearRecentApps(): void
  shellUrl(): string | null
  canInstallUpdates(): boolean
  openInstallSettings(): void
  installUpdate(url: string, sha256: string): Promise<void>
  addListener(event: "updateFailed", listener: (e: { message: string }) => void): { remove(): void }
}

/** Missing in Expo Go, where the shell can be looked at but nothing opens. */
export const host = requireOptionalNativeModule<Host>("TendrilHost")

/** A project's QR code holds the web page that opens it here (or offers the app); the project itself is next to it. */
export function projectUrl(scanned: string): string | null {
  const match = scanned.trim().match(/^((?:https?|exp):\/\/[^\s?#]+\/api\/device\/[^/?#\s]+)\/(?:open|manifest)(?:\?\S*)?$/)
  return match ? `${match[1]}/manifest` : null
}
