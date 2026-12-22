// Secrets in app code. Everything in an Expo app ships inside the JS bundle that anyone can unpack, so a live key
// written into a screen (or read from an env var that is bundled) is published the moment the app is. The prompt
// already forbids it; this makes it a blocking error. Only shapes that are unambiguous live credentials are matched,
// so a placeholder like "your-api-key" or a public anon key never trips it.

import type { Diagnostic } from "@app/shared/verify/types"

const KEY_SHAPES: { kind: string; re: RegExp }[] = [
  { kind: "a Stripe secret key", re: /\b[sr]k_live_[0-9a-zA-Z]{10,}/ },
  { kind: "an AWS access key ID", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { kind: "a private key", re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  { kind: "an Anthropic API key", re: /\bsk-ant-[0-9a-zA-Z_-]{20,}/ },
  { kind: "an OpenAI API key", re: /\bsk-(?:proj-)?[0-9a-zA-Z_-]{40,}/ },
  { kind: "a GitHub token", re: /\bgh[pousr]_[0-9a-zA-Z]{36,}/ },
  { kind: "a Slack token", re: /\bxox[abprs]-[0-9a-zA-Z-]{10,}/ },
  { kind: "a Supabase secret key", re: /\bsb_secret_[0-9a-zA-Z_-]{10,}/ },
]

// A JWT is only a secret when its payload says so: Supabase's anon key is public by design, its service-role key
// bypasses every access rule.
const JWT = /\beyJ[\w-]{8,}\.(eyJ[\w-]{8,})\.[\w-]{8,}/g
const isServiceRoleJwt = (payload: string) => {
  try {
    return (JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { role?: unknown }).role === "service_role"
  } catch {
    return false
  }
}

// An env var that reads like a credential. Even EXPO_PUBLIC_ ones are bundled, so the prefix is no excuse.
const SECRET_ENV = /\bprocess\.env\.(\w*(?:SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|TOKEN|API_KEY)\w*)/g

/** Scans the raw source, comments included: a key in a comment ships too. The message never repeats the value. */
export function secretDiagnostics(file: string, code: string): Diagnostic[] {
  const hits: { index: number; what: string }[] = []
  for (const { kind, re } of KEY_SHAPES) {
    const m = re.exec(code)
    if (m) hits.push({ index: m.index, what: kind })
  }
  for (const m of code.matchAll(JWT)) if (isServiceRoleJwt(m[1])) hits.push({ index: m.index, what: "a Supabase service-role key" })
  for (const m of code.matchAll(SECRET_ENV)) hits.push({ index: m.index, what: `the secret ${m[1]} read from the environment` })

  return hits.map(({ index, what }) => ({
    gate: "policy",
    code: "secret_in_code",
    severity: "error",
    file,
    line: code.slice(0, index).split("\n").length,
    message: `This file contains ${what}. App code is public once the app ships, so a secret here is leaked. Remove it: the app never needs one (accounts and data go through the app's backend hooks, and a public key goes in an EXPO_PUBLIC_ variable only if it is meant to be public).`,
  }))
}
