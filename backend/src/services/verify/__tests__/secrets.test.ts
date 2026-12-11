import { describe, expect, it } from "vitest"
import { policyGate } from "@/lib/verify/gates/policy"
import { secretDiagnostics } from "@/lib/verify/gates/secrets"

// Built from pieces so this file itself never contains a string a secret scanner would flag.
const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const jwt = (role: string) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ iss: "supabase", role })}.${"x".repeat(20)}`
const stripe = "sk_" + "live_" + "a".repeat(24)

const hits = (code: string) => secretDiagnostics("app/home.tsx", code)

describe("secretDiagnostics", () => {
  it.each([
    ["a Stripe secret key", `const k = "${stripe}"`],
    ["an AWS access key ID", `const k = "${"AKIA" + "ABCDEFGHIJKLMNOP"}"`],
    ["a private key", `const k = "${"-----BEGIN " + "RSA PRIVATE KEY-----"}\nabc"`],
    ["an Anthropic API key", `const k = "${"sk-ant-" + "a".repeat(30)}"`],
    ["an OpenAI API key", `const k = "${"sk-proj-" + "a".repeat(48)}"`],
    ["a GitHub token", `const k = "${"ghp_" + "a".repeat(36)}"`],
    ["a Supabase service-role key", `const k = "${jwt("service_role")}"`],
    ["the secret STRIPE_SECRET_KEY read from the environment", "const k = process.env.STRIPE_SECRET_KEY"],
    ["the secret EXPO_PUBLIC_API_TOKEN read from the environment", "const k = process.env.EXPO_PUBLIC_API_TOKEN"],
  ])("flags %s", (what, code) => {
    const [d] = hits(code)
    expect(d.code).toBe("secret_in_code")
    expect(d.severity).toBe("error")
    expect(d.message).toContain(what)
  })

  it("never repeats the secret in its message, and finds a key in a comment", () => {
    const [d] = hits(`// temp: ${stripe}\nexport default function Home() { return null }`)
    expect(d.message).not.toContain(stripe)
    expect(d.line).toBe(1)
  })

  it("leaves public keys, placeholders and ordinary env reads alone", () => {
    expect(hits(`const k = "${jwt("anon")}"`)).toEqual([])
    expect(hits(`const k = "sk_test_${"a".repeat(24)}"`)).toEqual([])
    expect(hits(`const k = "your-api-key-here"`)).toEqual([])
    expect(hits("const u = process.env.EXPO_PUBLIC_API_URL; const m = process.env.NODE_ENV")).toEqual([])
  })
})

describe("policyGate", () => {
  it("blocks a file with a secret", () => {
    const r = policyGate({ files: { "app/home.tsx": `export default function Home() { const k = "${stripe}"; return null }` } })
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "secret_in_code")).toBe(true)
  })
})
