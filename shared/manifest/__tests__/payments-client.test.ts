import { describe, expect, it } from "vitest"
import { BACKEND_CALLS_MODULE, NO_BACKEND_FEATURES, providerInfo } from "@app/shared/app-backend/providers"
import { PAYMENT_FUNCTION, paymentsClientSource } from "@app/shared/manifest/payments-client"
import type { AppManifest } from "@app/shared/manifest/schema"
import { typeErrors } from "./type-check"

const manifest = {
  collections: {
    classes: { label: "Classes", fields: { price: { type: "number" } }, seed: [], access: "shared" },
    bookings: { label: "Bookings", fields: { class: { type: "relation", to: "classes" }, paidAt: { type: "datetime" } }, seed: [], access: "private", payment: { label: "Class booking", price: "class.price", paid: "paidAt" } },
  },
} as unknown as AppManifest

const STUBS = `
declare module "react-native" {
  export const Linking: { openURL(url: string): Promise<void> }
  export const AppState: { addEventListener(type: "change", listener: (state: string) => void): { remove(): void } }
}
declare module "@/lib/supabase" {
  export const queryClient: { invalidateQueries(): Promise<void> }
}
declare module "@/toast" {
  export const toast: { error(message: string): void; success(message: string): void }
}
declare module "@/stores/useBookingsStore" {
  export const useBookingsStore: { getState(): { update(id: string, patch: { paidAt?: string | null }): void } }
}
`
const USAGE = `
import { pay, usePay, PaymentError } from "./lib/payments"
export async function run(id: string) {
  const paid: boolean = await pay("bookings", id)
  const { pay: start, paying } = usePay()
  return [paid, await start("bookings", id), paying, new PaymentError("x").message]
}
`
const STORE = { "stores/useBookingsStore.ts": "", "toast/index.tsx": "" }
const DIRECT = providerInfo("supabase").features

describe("lib/payments.ts", () => {
  it.each([
    ["in an app whose backend runs its server side", { features: DIRECT, queryClientModule: "@/lib/supabase", files: STORE }, true],
    ["in an app whose backend doesn't", { features: NO_BACKEND_FEATURES, queryClientModule: "@/lib/supabase", files: STORE }, false],
    ["without a backend, marking the record paid in its store", { files: STORE }, false],
    ["without a backend or toasts", { files: {} }, false],
  ])("type-checks %s", (_name, opts, direct) => {
    const source = paymentsClientSource(manifest, opts)
    expect(typeErrors({ name: "payments", source }, USAGE, STUBS)).toEqual([])
    expect(source.includes(BACKEND_CALLS_MODULE)).toBe(direct)
    expect(source.includes(JSON.stringify(PAYMENT_FUNCTION))).toBe(direct)
  }, 30_000)

  it("only takes the collections that have a payment rule", () => {
    const source = paymentsClientSource(manifest, { files: STORE })
    expect(typeErrors({ name: "payments", source }, `import { pay } from "./lib/payments"\nexport const x = pay("classes", "c1")`, STUBS).length).toBeGreaterThan(0)
    expect(source).toContain(`paid: "paidAt"`)
  }, 30_000)
})
