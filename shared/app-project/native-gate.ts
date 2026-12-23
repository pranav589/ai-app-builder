// Decides whether a native package asked for in chat may go into the next Tendril app without a person looking at it.
// Native code runs inside everyone's app, so only widely used, established, openly licensed packages pass on their own.

export type PackageFacts = {
  weeklyDownloads: number
  /** When the requested version was published. */
  publishedAt: string
  deprecated: boolean
  /** SPDX id from package.json, null when it has none. */
  license: string | null
  /** A package that ships an Expo config plugin can edit the app's manifest or take secrets, which only a person can judge. */
  hasConfigPlugin: boolean
}

export const GATE = { minWeeklyDownloads: 10_000, minAgeDays: 90 }

const OSI_LICENSES = ["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "MPL-2.0", "Zlib"]

/** The reasons a package needs a person's approval; none means it can be added automatically. */
export function gateReasons(facts: PackageFacts, now = new Date()): string[] {
  const reasons: string[] = []
  if (facts.weeklyDownloads < GATE.minWeeklyDownloads) reasons.push(`only ${facts.weeklyDownloads} weekly downloads`)
  const ageDays = (now.getTime() - new Date(facts.publishedAt).getTime()) / 86_400_000
  if (!(ageDays >= GATE.minAgeDays)) reasons.push(`this version is ${Math.max(0, Math.floor(ageDays || 0))} days old`)
  if (facts.deprecated) reasons.push("it is deprecated")
  if (!facts.license || !OSI_LICENSES.includes(facts.license)) reasons.push(`license ${facts.license ?? "missing"} is not a known open-source one`)
  if (facts.hasConfigPlugin) reasons.push("it ships a config plugin")
  return reasons
}
