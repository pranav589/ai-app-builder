// What the gate (shared/app-project/native-gate.ts) needs to know about a package, from the npm registry and the
// copy already installed in the package cache.

import fs from "node:fs"
import path from "node:path"

import type { PackageFacts } from "@app/shared/app-project/native-gate"
import { cacheDirOf } from "@/lib/packages/location"

type Registry = { time?: Record<string, string>; versions?: Record<string, { license?: string; deprecated?: string }> }

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return (await res.json()) as T
}

export async function packageFacts(name: string, version: string): Promise<PackageFacts> {
  const encoded = name.replace("/", "%2F")
  const [registry, downloads] = await Promise.all([
    getJson<Registry>(`https://registry.npmjs.org/${encoded}`),
    getJson<{ downloads?: number }>(`https://api.npmjs.org/downloads/point/last-week/${encoded}`),
  ])
  const meta = registry.versions?.[version]
  return {
    weeklyDownloads: downloads.downloads ?? 0,
    publishedAt: registry.time?.[version] ?? "",
    deprecated: Boolean(meta?.deprecated),
    license: typeof meta?.license === "string" ? meta.license : null,
    hasConfigPlugin: fs.existsSync(path.join(cacheDirOf(name, version), "node_modules", name, "app.plugin.js")),
  }
}
