import { createHash } from "node:crypto"

// app.json fields that change on every publish or are filled in by EAS, not by the app: leaving them out keeps the
// hash equal across builds and updates of the same native app.
const NOT_NATIVE = ["version", "extra", "owner", "updates", "runtimeVersion"]

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted((value as Record<string, unknown>)[k])]))
      : value

const parse = (text: string): Record<string, unknown> => {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return {}
  }
}

/**
 * What an installed build is made of, natively: its dependencies and native app config (plugins, icon, name, bundle
 * ID...). An over-the-air update only reaches builds with the same native make-up, so a change here needs a new
 * build. Tendril's own check, so the creator is told up front; Expo's fingerprint runtime version is what actually
 * keeps an incompatible update off an installed app.
 */
export function nativeConfigHash(packageJsonText: string, appJsonText: string): string {
  const pkg = parse(packageJsonText)
  const expo = { ...((parse(appJsonText).expo as Record<string, unknown> | undefined) ?? {}) }
  for (const key of NOT_NATIVE) delete expo[key]
  const input = JSON.stringify(sorted({ dependencies: pkg.dependencies ?? {}, expo }))
  return createHash("sha256").update(input).digest("hex")
}
