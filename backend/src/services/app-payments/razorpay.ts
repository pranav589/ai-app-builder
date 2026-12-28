import { PAYMENT_PROVIDERS } from "@app/shared/payments/providers"
import type { PaymentGateway } from "./gateway"

// Razorpay through Payment Links: a hosted page that takes UPI, cards and netbanking, opened in the browser, so no
// native SDK. The link's reference_id is the app's payment id. Razorpay signs its redirect with the key secret and its
// webhooks with a webhook secret of the creator's choosing.

const [KEY_ID, KEY_SECRET, WEBHOOK_SECRET] = Object.keys(PAYMENT_PROVIDERS.razorpay.keys)

export const razorpayGateway: PaymentGateway = {
  id: "razorpay",
  source: `const RAZORPAY = "https://api.razorpay.com/v1"

async function razorpay(path: string, body?: unknown): Promise<Row> {
  const auth = "Basic " + btoa(env("${KEY_ID}") + ":" + env("${KEY_SECRET}"))
  const res = await fetch(RAZORPAY + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: auth, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  })
  const out = (await res.json().catch(() => ({}))) as { error?: { code?: string; description?: string } } & Row
  if (res.status === 401) throw new Refused(503, "key_rejected", "Razorpay didn't accept the app's keys.")
  if (!res.ok) {
    console.error("razorpay", res.status, out.error?.code)
    throw new Refused(502, "provider", out.error?.description ?? "Razorpay couldn't handle the payment.")
  }
  return out
}

const GATEWAY: Gateway = {
  async open(c) {
    const link = await razorpay("/payment_links", {
      amount: c.amount,
      currency: c.currency,
      description: c.label,
      reference_id: c.reference,
      expire_by: c.expiresAt,
      callback_url: c.returnUrl,
      callback_method: "get",
    })
    return { id: String(link.id), url: String(link.short_url) }
  },

  async status(id) {
    const link = await razorpay("/payment_links/" + id)
    const payments = (link.payments as Row[] | null | undefined) ?? []
    const paid = payments.find((p) => p.status === "captured") ?? payments[0]
    if (link.status === "paid") return { status: "paid", paymentId: paid ? String(paid.payment_id) : undefined }
    return { status: link.status === "expired" || link.status === "cancelled" ? "closed" : "pending" }
  },

  async returned(url) {
    const q = (name: string) => url.searchParams.get("razorpay_" + name) ?? ""
    const signed = [q("payment_link_id"), q("payment_link_reference_id"), q("payment_link_status"), q("payment_id")].join("|")
    if (q("payment_link_status") !== "paid" || !same(await hmac(env("${KEY_SECRET}"), signed), q("signature"))) return null
    return { reference: q("payment_link_reference_id"), paymentId: q("payment_id") }
  },

  isWebhook: (req) => req.headers.has("x-razorpay-signature"),

  async webhook(req, raw) {
    if (!same(await hmac(env("${WEBHOOK_SECRET}"), raw), req.headers.get("x-razorpay-signature") ?? "")) throw new Refused(401, "signature", "The webhook signature doesn't match.")
    const event = JSON.parse(raw) as { event?: string; payload?: { payment_link?: { entity?: Row }; payment?: { entity?: Row } } }
    if (event.event !== "payment_link.paid") return null
    return { reference: String(event.payload?.payment_link?.entity?.reference_id ?? ""), paymentId: String(event.payload?.payment?.entity?.id ?? "") }
  },
}`,
}
