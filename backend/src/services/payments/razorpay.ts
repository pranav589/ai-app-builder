import { createHmac, timingSafeEqual } from "node:crypto"

const API = "https://api.razorpay.com/v1"

export class PaymentsNotConfiguredError extends Error {
  status = 503
  constructor() {
    super("Payments aren't set up on this server yet.")
  }
}

export function razorpayKeys(): { keyId: string; keySecret: string } {
  const keyId = process.env.RAZORPAY_KEY_ID
  const keySecret = process.env.RAZORPAY_KEY_SECRET
  if (!keyId || !keySecret) throw new PaymentsNotConfiguredError()
  return { keyId, keySecret }
}

/** Creates a Razorpay order; the order, not the browser, fixes the amount that can be paid. */
export async function createRazorpayOrder(amountPaise: number, receipt: string): Promise<string> {
  const { keyId, keySecret } = razorpayKeys()
  const res = await fetch(`${API}/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}` },
    body: JSON.stringify({ amount: amountPaise, currency: "INR", receipt }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as { id?: string; error?: { description?: string } } | null
  if (!res.ok || !body?.id) {
    // The browser only gets a generic message; the real reason (e.g. rejected keys) belongs in the server log.
    console.error("Razorpay order failed", res.status, body?.error?.description)
    throw Object.assign(new Error("Razorpay wouldn't create the order. Try again in a moment."), { status: 502 })
  }
  return body.id
}

function hexMatches(expectedHex: string, givenHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex")
  const given = Buffer.from(givenHex, "hex")
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** The signature Checkout hands the browser after a payment: HMAC-SHA256 of `<order id>|<payment id>` keyed with the key secret. */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
  const { keySecret } = razorpayKeys()
  return hexMatches(createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex"), signature)
}

/** `X-Razorpay-Signature` on a webhook: HMAC-SHA256 of the raw body keyed with the webhook secret. */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  if (!secret || !signature) return false
  return hexMatches(createHmac("sha256", secret).update(rawBody).digest("hex"), signature)
}
