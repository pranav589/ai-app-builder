import dns from "node:dns/promises"
import net from "node:net"

import { isPublicAddress } from "../../api-probe/safe-get"
import { AppBackendError, type AppEnv } from "../contract"

// A CloudHike project's environment is data the builder controls: the platform server later connects to
// DATABASE_URL, fetches AUTH_URL and talks S3 to S3_ENDPOINT on the strength of it. Each must be a supported scheme
// and point at a public address, or a builder could aim this server at its own network (loopback, private ranges,
// the cloud metadata address) and read answers back through the app's data and auth calls.
const TARGETS: { key: string; protocols: string[] }[] = [
  { key: "DATABASE_URL", protocols: ["postgres:", "postgresql:"] },
  { key: "DIRECT_URL", protocols: ["postgres:", "postgresql:"] },
  { key: "AUTH_URL", protocols: ["https:"] },
  { key: "S3_ENDPOINT", protocols: ["https:"] },
]

// Resolving on every data call would add a DNS round trip to each; a minute is short enough to notice a changed record.
const TTL_MS = 60_000
const checked = new Map<string, number>()

const rejected = (key: string) =>
  new AppBackendError(`The app's backend setting ${key} points at an address that isn't allowed. Reconnect the backend to fix it.`, 409)

async function assertPublicHost(key: string, hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, "")
  const addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address)
  if (!addresses.length || !addresses.every(isPublicAddress)) throw rejected(key)
}

/**
 * Throws unless every connection target in a CloudHike environment uses a supported scheme and resolves only to public
 * addresses. The check resolves the name itself and the client resolves it again when it connects, so a record that
 * changes in between can still slip through; the scheme, literal-address and DNS checks close the direct routes.
 */
export async function assertPublicEnvTargets(env: AppEnv): Promise<void> {
  for (const { key, protocols } of TARGETS) {
    const value = env[key]
    if (!value) continue
    const cacheKey = `${key}=${value}`
    if ((checked.get(cacheKey) ?? 0) > Date.now()) continue

    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw rejected(key)
    }
    if (!protocols.includes(url.protocol) || !url.hostname) throw rejected(key)
    // The Postgres client lets these query parameters replace the host the URL names.
    if (url.protocol.startsWith("postgres") && ["host", "hostaddr"].some((p) => url.searchParams.has(p))) throw rejected(key)

    await assertPublicHost(key, url.hostname)
    checked.set(cacheKey, Date.now() + TTL_MS)
  }
}
