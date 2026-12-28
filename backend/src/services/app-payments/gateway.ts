import type { PaymentProviderId } from "@app/shared/payments/providers"

// A payment provider's server side, for a generated app's payment function. It is JavaScript that runs inside that
// function, so any backend provider whose functions run JavaScript can deploy it (supabase/payment-function.ts does),
// and everything outside the gateway (which record, what amount, marking it paid) is the same for every provider.
//
// The source defines `const GATEWAY: Gateway`, with the function's own helpers in scope: env(name) (a key, or a
// "key_missing" refusal), Refused, hmac(key, text) (hex HMAC-SHA256) and same(a, b) (constant-time compare).

/** The shape GATEWAY has, declared in the function so a gateway's source is checked against it. */
export const GATEWAY_TYPE = `type Checkout = { amount: number; currency: string; label: string; reference: string; returnUrl: string; expiresAt: number }
type Paid = { reference: string; paymentId: string }
type Gateway = {
  /** Opens a checkout for amount (minor units), which the person pays on the page at url. */
  open(c: Checkout): Promise<{ id: string; url: string }>
  /** Where the checkout opened as id stands. */
  status(id: string): Promise<{ status: "paid" | "pending" | "closed"; paymentId?: string }>
  /** The provider sent the person back to returnUrl: the payment it reports, if its signature holds and it was paid. */
  returned(url: URL): Promise<Paid | null>
  /** Whether a request is the provider's webhook. */
  isWebhook(req: Request): boolean
  /** A paid payment from the webhook, or null for other events. Refuses (401) one whose signature doesn't hold. */
  webhook(req: Request, raw: string): Promise<Paid | null>
}`

export type PaymentGateway = {
  id: PaymentProviderId
  /** Defines GATEWAY (see GATEWAY_TYPE). */
  source: string
}
