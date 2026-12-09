"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"

import type { CreditOrder, CreditPack } from "@app/shared/credits"
import { useAuth } from "@/components/auth/auth-provider"
import { apiClient } from "@/lib/api-client"

interface CheckoutResult {
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
}

interface RazorpayCheckout {
  open(): void
  on(event: "payment.failed", handler: (r: { error: { description?: string } }) => void): void
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckout
  }
}

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js"

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = CHECKOUT_SRC
    script.onload = () => resolve()
    script.onerror = () => reject(new Error("Couldn't load the payment window. Check your connection and try again."))
    document.head.appendChild(script)
  })
}

/** Opens Razorpay Checkout and resolves with its signed result; resolves null if the user closes it without paying. */
function pay(order: CreditOrder, email: string, name: string | null): Promise<CheckoutResult | null> {
  return new Promise((resolve, reject) => {
    const checkout = new window.Razorpay!({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amountPaise,
      currency: "INR",
      name: "Tendril",
      description: "Credits",
      prefill: { email, name: name ?? undefined },
      handler: (result: CheckoutResult) => resolve(result),
      modal: { ondismiss: () => resolve(null) },
    })
    checkout.on("payment.failed", (r) => reject(new Error(r.error.description ?? "The payment didn't go through.")))
    checkout.open()
  })
}

/** Buys a credit pack. Resolves true once the credits are on the account, false if the user backed out. */
export function useBuyCredits() {
  const { user, refreshUser } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (pack: CreditPack): Promise<boolean> => {
      await loadCheckout()
      const order = (await apiClient.post<CreditOrder>("/api/credits/orders", { packId: pack.id })).data
      const result = await pay(order, user?.email ?? "", user?.name ?? null)
      if (!result) return false
      await apiClient.post("/api/credits/confirm", {
        orderId: result.razorpay_order_id,
        paymentId: result.razorpay_payment_id,
        signature: result.razorpay_signature,
      })
      return true
    },
    onSuccess: async (paid) => {
      if (!paid) return
      await Promise.all([refreshUser(), queryClient.invalidateQueries({ queryKey: ["credit-ledger"] })])
    },
  })
}
