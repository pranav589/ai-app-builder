import { createHmac, timingSafeEqual } from "node:crypto"

/**
 * The server-wide PUBLISH_WEBHOOK_SECRET never leaves the server. Each project gets a key derived
 * from it, and that derived key is what is stored in the builder's GitHub repo. Builders control
 * their own repo's workflows, so a shared secret there would let any builder sign callbacks for
 * every other project.
 */
export function projectWebhookSecret(projectId: string): string | undefined {
  const master = process.env.PUBLISH_WEBHOOK_SECRET
  if (!master) return undefined
  return createHmac("sha256", master).update(`publish-webhook:${projectId}`).digest("hex")
}

/**
 * Creates a Stripe-style `t=<timestamp>,v1=<hex>` signature header
 * computed as HMAC-SHA256 over `${t}.${rawBody}`.
 */
export function createPublishWebhookSignature(rawBody: string, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const hmac = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")
  return `t=${timestamp},v1=${hmac}`
}

/**
 * Checks `x-publish-signature: t=<unix seconds>,v1=<hex>`, where v1 is
 * HMAC-SHA256 of `<t>.<raw body>` keyed with the secret derived for `projectId`, so a signature
 * only authenticates events for the project whose key signed it.
 */
export function verifyPublishWebhookSignature(
  rawBody: string,
  header: string | null,
  projectId: string,
  toleranceSeconds = 300
): boolean {
  const key = projectWebhookSecret(projectId)
  if (!key || !header) return false

  let t = ""
  const sigs: string[] = []
  for (const part of header.split(",")) {
    const [k, v] = part.trim().split("=", 2)
    if (k === "t") t = v ?? ""
    else if (k === "v1" && v) sigs.push(v)
  }

  const ts = Number(t)
  if (!t || !Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > toleranceSeconds) return false

  const expected = createHmac("sha256", key).update(`${t}.${rawBody}`).digest()
  return sigs.some((s) => {
    const got = Buffer.from(s, "hex")
    return got.length === expected.length && timingSafeEqual(got, expected)
  })
}
