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

const invalidSignature = () => Object.assign(new Error("Invalid webhook signature"), { status: 401 })

/**
 * A workflow report whose signature checks out, with the row it is about. The key is bound to the row's own project,
 * never to anything the sender says, and an unknown id answers like a bad signature, so ids can't be probed.
 */
export async function readSignedReport<T extends { projectId: string }>(
  rawBody: string,
  sigHeader: string | null,
  idField: string,
  load: (id: string) => Promise<T | null | undefined>
): Promise<{ row: T; payload: Record<string, unknown> }> {
  if (!sigHeader) throw invalidSignature() // skip the lookup for unsigned requests
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { status: 400 })
  }
  const id = typeof payload[idField] === "string" ? (payload[idField] as string) : ""
  if (!id) throw Object.assign(new Error(`Missing ${idField}`), { status: 400 })
  const row = await load(id)
  if (!row || !verifyPublishWebhookSignature(rawBody, sigHeader, row.projectId)) throw invalidSignature()
  return { row, payload }
}
