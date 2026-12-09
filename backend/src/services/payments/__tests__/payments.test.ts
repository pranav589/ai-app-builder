import { createHmac } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  order: undefined as { id: string; userId: string; credits: number; amountPaise: number } | undefined,
  inserted: [] as unknown[],
  balanceAdds: [] as unknown[],
  paymentsSeen: new Set<string>(),
}))

vi.mock("@/db", () => {
  const tx = {
    insert: () => ({
      values: (v: { paymentId: string }) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if (h.paymentsSeen.has(v.paymentId)) return []
            h.paymentsSeen.add(v.paymentId)
            h.inserted.push(v)
            return [{ id: 1 }]
          },
        }),
      }),
    }),
    update: () => ({ set: (v: unknown) => ({ where: async () => void h.balanceAdds.push(v) }) }),
  }
  return {
    creditLedger: {},
    users: { id: "id", credits: "credits" },
    paymentOrders: { id: "id", userId: "user_id" },
    db: {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => (h.order ? [h.order] : []) }) }) }),
      transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  }
})

import { confirmPayment, handlePaymentWebhook, settlePayment } from "../payments.service"

const sign = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex")
const captured = (orderId: string, paymentId: string) =>
  JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: paymentId, order_id: orderId, status: "captured" } } } })

beforeEach(() => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_id"
  process.env.RAZORPAY_KEY_SECRET = "key-secret"
  process.env.RAZORPAY_WEBHOOK_SECRET = "hook-secret"
  h.order = { id: "order_1", userId: "u1", credits: 110, amountPaise: 10000 }
  h.inserted.length = 0
  h.balanceAdds.length = 0
  h.paymentsSeen.clear()
})

describe("settlePayment", () => {
  it("credits the order's own credits once, however often the payment is reported", async () => {
    expect(await settlePayment("order_1", "pay_1")).toBe(110)
    expect(await settlePayment("order_1", "pay_1")).toBe(0)
    expect(h.inserted).toHaveLength(1)
    expect(h.balanceAdds).toHaveLength(1)
  })

  it("ignores an order it didn't create", async () => {
    h.order = undefined
    expect(await settlePayment("order_x", "pay_1")).toBe(0)
    expect(h.inserted).toHaveLength(0)
  })
})

describe("handlePaymentWebhook", () => {
  it("credits a captured payment with a good signature", async () => {
    const body = captured("order_1", "pay_1")
    await handlePaymentWebhook(body, sign("hook-secret", body))
    expect(h.inserted).toHaveLength(1)
  })

  it("rejects a wrong or missing signature and credits nothing", async () => {
    const body = captured("order_1", "pay_1")
    await expect(handlePaymentWebhook(body, sign("other", body))).rejects.toMatchObject({ status: 401 })
    await expect(handlePaymentWebhook(body, null)).rejects.toMatchObject({ status: 401 })
    expect(h.inserted).toHaveLength(0)
  })

  it("answers events other than a captured payment without crediting", async () => {
    const body = JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { id: "pay_2", order_id: "order_1", status: "failed" } } } })
    await handlePaymentWebhook(body, sign("hook-secret", body))
    expect(h.inserted).toHaveLength(0)
  })

  it("is not fooled by a body altered after signing", async () => {
    const body = captured("order_1", "pay_1")
    await expect(handlePaymentWebhook(captured("order_1", "pay_9"), sign("hook-secret", body))).rejects.toMatchObject({ status: 401 })
  })
})

describe("confirmPayment", () => {
  it("credits when Checkout's signature matches and the order is the caller's", async () => {
    await confirmPayment("u1", "order_1", "pay_1", sign("key-secret", "order_1|pay_1"))
    expect(h.inserted).toHaveLength(1)
  })

  it("refuses a bad signature, and someone else's order", async () => {
    await expect(confirmPayment("u1", "order_1", "pay_1", sign("nope", "order_1|pay_1"))).rejects.toMatchObject({ status: 400 })
    await expect(confirmPayment("u2", "order_1", "pay_1", sign("key-secret", "order_1|pay_1"))).rejects.toMatchObject({ status: 400 })
    expect(h.inserted).toHaveLength(0)
  })
})
