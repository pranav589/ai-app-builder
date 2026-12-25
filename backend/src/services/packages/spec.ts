// What a person (or the model) may ask to install. Only registry names and plain versions pass: no URL, git, file or
// alias specs, which would let a request pull code from anywhere or from this machine.

const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const VERSION = /^(?:latest|[~^]?\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?)$/

export type PackageRequest = { name: string; range: string }

/** "date-fns", "date-fns@4" or "@scope/pkg@^1.2.0". */
export function parsePackageRequest(input: string): PackageRequest | { error: string } {
  const text = input.trim()
  const at = text.lastIndexOf("@")
  const split = at > 0 ? at : text.length
  const name = text.slice(0, split)
  const range = at > 0 ? text.slice(at + 1) : "latest"
  if (name.length > 214 || !NAME.test(name)) return { error: `"${input}" is not an npm package name.` }
  if (!VERSION.test(range)) return { error: `"${range}" is not a plain version. Use a number like 4 or ^4.1.0.` }
  return { name, range }
}

/** Folder-safe key of an installed package: "@scope/pkg" at 1.0.0 -> "@scope+pkg@1.0.0". */
export const packageKey = (name: string, version: string) => `${name.replace("/", "+")}@${version}`
