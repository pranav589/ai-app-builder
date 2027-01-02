// An online service is the person's choice: the app may only read ones they gave, agreed to, or already use. A prompt
// alone didn't hold: asked for one more live number, the model wrote an address from memory without asking. It didn't
// exist, and the reply still called the number live.

import { isAppOwned } from "@app/shared/verify/ownership"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
import { probeUrls } from "../../api-probe/sample"
import type { Gate } from "../pipeline"

type Address = { url: string; /** Part of it is filled in by the code, so it can't be called as written. */ partial: boolean }

/** The web addresses in a hook that makes requests (the only files that may, see policy.ts). */
export function addressesIn(path: string, code: string): Address[] {
  if (!path.startsWith("hooks/") || !isAppOwned(path) || !/\bfetch\s*\(|\buseLiveFeed\b/.test(code)) return []
  return [...code.matchAll(/["'`]((?:https?|wss?):\/\/[^\s"'`$]+)(\$\{)?/g)].map((m) => ({ url: m[1], partial: !!m[2] }))
}

export const hostOf = (url: string) => /^(?:https?|wss?):\/\/([^/?#]+)/i.exec(url)?.[1].toLowerCase() ?? ""
const pathOf = (url: string) => url.split(/[?#]/)[0].replace(/\/$/, "")

/** `agreed` are the URLs the person gave or said yes to; what the app called before the change counts as well. */
export function agreedApisGate(agreed: string[]): Gate {
  return async function agreedApis(ws: Workspace, changed?: string[], _key?: string, base?: Workspace) {
    const t0 = performance.now()
    const known = [...agreed, ...Object.entries(base?.files ?? {}).flatMap(([p, code]) => addressesIn(p, code).map((a) => a.url))]
    const hosts = new Set(known.map(hostOf))
    // A base address the code adds a path to ("https://api.x.dev/v1") is the start of a known one.
    const isKnown = (url: string) => known.some((k) => pathOf(k).startsWith(pathOf(url)))
    const fresh = (changed ?? Object.keys(ws.files)).flatMap((file) => addressesIn(file, ws.files[file] ?? "").filter((a) => !isKnown(a.url)).map((a) => ({ file, ...a })))

    const diagnostics: Diagnostic[] = fresh
      .filter((a) => !hosts.has(hostOf(a.url)))
      .map(({ file, url }) => ({
        gate: "policy",
        code: "api_not_agreed",
        severity: "error",
        file,
        message: `The person was never asked about ${url}. Use only the APIs they gave or agreed to. If the request needs this one, call ask_question instead of changing files: name it, say what the app would get from it, give the full URL with real example values, and ask whether you may use it.`,
      }))
    const callable = fresh.filter((a) => hosts.has(hostOf(a.url)) && !a.partial)
    const probes = await probeUrls(callable.map((a) => a.url))
    probes.forEach((p, i) => {
      if (p.ok && !p.needsKey) return
      diagnostics.push({
        gate: "policy",
        code: "api_not_working",
        severity: "error",
        file: callable[i].file,
        message: `${p.url} was just tested and can't be used: ${p.reason ?? "it needs a key."} Never guess an address. Use one that is known to work, or leave this part out and say in the reply that you found no working source for it.`,
      })
    })
    return { gate: "policy", ok: !diagnostics.length, ms: performance.now() - t0, diagnostics }
  }
}
