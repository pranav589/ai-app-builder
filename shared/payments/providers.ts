// The payment providers a generated app can take payments with. A payment rule (app-runtime/payment-rule.ts) never names
// one: the amount, the paid field and the app's code are the same whichever provider runs the checkout. Each provider's
// server side is a gateway (backend/src/services/payments/), and nothing else knows how it works.

export type PaymentProviderId = "razorpay"

type KeyInfo = {
  label: string
  /** Where it is found. `{webhookUrl}` is replaced with the address of the app's payment function. */
  help: string
  url: string
}

type PaymentProviderInfo = {
  label: string
  /** ISO currency code, the symbol shown with amounts and its name in words. */
  currency: string
  symbol: string
  currencyName: string
  /** Minor units in one unit of the currency (paise in a rupee): amounts go to the provider in these. */
  minorUnits: number
  /** The smallest and largest one payment may be, in whole units of the currency. */
  min: number
  max: number
  /** The keys the creator sets from the Integrations panel, by the name the server reads them as. */
  keys: Record<string, KeyInfo>
}

export const PAYMENT_PROVIDERS: Record<PaymentProviderId, PaymentProviderInfo> = {
  razorpay: {
    label: "Razorpay",
    currency: "INR",
    symbol: "₹",
    currencyName: "rupees",
    minorUnits: 100,
    min: 1,
    max: 500_000,
    keys: {
      RAZORPAY_KEY_ID: { label: "Razorpay Key ID", help: "Razorpay Dashboard → Account & Settings → API Keys. Use a test key (rzp_test_…) until you go live.", url: "https://dashboard.razorpay.com/app/website-app-settings/api-keys" },
      RAZORPAY_KEY_SECRET: { label: "Razorpay Key Secret", help: "Shown once, next to the Key ID, when you generate the key.", url: "https://dashboard.razorpay.com/app/website-app-settings/api-keys" },
      RAZORPAY_WEBHOOK_SECRET: {
        label: "Razorpay webhook secret",
        help: "Razorpay Dashboard → Webhooks → Add New Webhook: URL {webhookUrl}, event payment_link.paid, and a secret you make up. Paste the same secret here.",
        url: "https://dashboard.razorpay.com/app/webhooks",
      },
    },
  },
}

/** The provider an app takes payments with. There is one so far; a per-app choice comes with the second. */
export const APP_PAYMENT_PROVIDER: PaymentProviderId = "razorpay"

/** What the creator is told about each of the provider's keys, with the app's own webhook address filled in. */
export function paymentKeyInfo(provider: PaymentProviderId, webhookUrl: string): Record<string, KeyInfo> {
  return Object.fromEntries(Object.entries(PAYMENT_PROVIDERS[provider].keys).map(([name, k]) => [name, { ...k, help: k.help.replace("{webhookUrl}", webhookUrl) }]))
}

/** Every provider's key names: the AI never declares these itself. */
export const PAYMENT_KEY_NAMES: ReadonlySet<string> = new Set(Object.values(PAYMENT_PROVIDERS).flatMap((p) => Object.keys(p.keys)))
