// A rough price for a build before it starts, shown at plan approval. The range comes from a handful of early builds
// (about 3 to 7 credits per screen), so revisit it once there is more usage data. The real charge is what the run costs.
const CREDITS_PER_SCREEN = { low: 3, high: 7 }

export function estimateBuildCredits(screens: number): { low: number; high: number } {
  const n = Math.max(1, Math.floor(screens))
  return { low: n * CREDITS_PER_SCREEN.low, high: n * CREDITS_PER_SCREEN.high }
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
