// A rough price for a build before it starts, shown at plan approval: a fixed part (the foundation and app shell) plus
// a per-screen part. Fitted on 26 real builds (credits at CREDIT_MARGIN 4: about 3.6 + 3.3 per screen, p10 to p90 about
// -4 to +3.5 around that) and a 10-app eval (cheaper: about 2.6 per screen including the fixed part), 2026-12-10.
// The range covers 25 of the 26 real builds. The real charge is what the run costs, so revisit this if prompts or
// models change.
const FIXED = { low: 2, high: 4 }
const PER_SCREEN = { low: 2, high: 6 }

export function estimateBuildCredits(screens: number): { low: number; high: number } {
  const n = Math.max(1, Math.floor(screens))
  return { low: FIXED.low + n * PER_SCREEN.low, high: FIXED.high + n * PER_SCREEN.high }
}

/** Top-up packs. One credit is about one rupee; the bigger packs add bonus credits. Prices are in rupees; the server converts to paise. */
export const CREDIT_PACKS = [
  { id: "p50", rupees: 50, credits: 50 },
  { id: "p100", rupees: 100, credits: 110 },
  { id: "p500", rupees: 500, credits: 600 },
] as const

export type CreditPack = (typeof CREDIT_PACKS)[number]

/** What Checkout needs to open: the order to pay and the public key id. */
export interface CreditOrder {
  orderId: string
  amountPaise: number
  keyId: string
}
