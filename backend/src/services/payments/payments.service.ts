import { eq, sql } from "drizzle-orm"

import { creditLedger, db, paymentOrders, users } from "@/db"
import { CREDIT_PACKS, type CreditOrder } from "@app/shared/credits"
import { createRazorpayOrder, razorpayKeys, verifyCheckoutSignature, verifyWebhookSignature } from "./razorpay"

const badRequest = (message: string, status = 400) => Object.assign(new Error(message), { status })

export async function createOrder(userId: string, packId: unknown): Promise<CreditOrder> {
  const pack = CREDIT_PACKS.find((p) => p.id === packId)
  if (!pack) throw badRequest("Unknown credit pack.")
  const { keyId } = razorpayKeys()
  const amountPaise = pack.rupees * 100
  const orderId = await createRazorpayOrder(amountPaise, `u-${userId}`.slice(0, 40))
  await db.insert(paymentOrders).values({ id: orderId, userId, credits: pack.credits, amountPaise })
  return { orderId, amountPaise, keyId }
}

/**
 * Adds the credits of a paid order to its owner. The unique payment id makes this safe to call from both the
 * browser's confirmation and the webhook, in any order and any number of times: only the first one credits.
 * Returns the credits added, 0 when this payment was already counted.
 */
export async function settlePayment(orderId: string, paymentId: string): Promise<number> {
  const [order] = await db.select().from(paymentOrders).where(eq(paymentOrders.id, orderId)).limit(1)
  // Not an order of ours (the account may take other payments): nothing to credit, and no error, so Razorpay doesn't retry.
  if (!order) return 0
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(creditLedger)
      .values({ userId: order.userId, amount: order.credits, kind: "topup", paymentId })
      .onConflictDoNothing()
      .returning({ id: creditLedger.id })
    if (!inserted.length) return 0
    await tx.update(users).set({ credits: sql`${users.credits} + ${order.credits}` }).where(eq(users.id, order.userId))
    return order.credits
  })
}

/** The browser reports a finished payment; its signature proves Razorpay issued it for this order, and the order must be the caller's. */
export async function confirmPayment(userId: string, orderId: string, paymentId: string, signature: string): Promise<number> {
  const [order] = await db.select({ userId: paymentOrders.userId }).from(paymentOrders).where(eq(paymentOrders.id, orderId)).limit(1)
  if (!order || order.userId !== userId || !verifyCheckoutSignature(orderId, paymentId, signature)) throw badRequest("That payment couldn't be verified.")
  return settlePayment(orderId, paymentId)
}

/** Razorpay's own report of a captured payment, for when the browser never got to confirm it (closed tab, lost connection). */
export async function handlePaymentWebhook(rawBody: string, signature: string | null): Promise<void> {
  if (!verifyWebhookSignature(rawBody, signature)) throw badRequest("Invalid webhook signature", 401)
  const event = JSON.parse(rawBody) as { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string; status?: string } } } }
  const payment = event.payload?.payment?.entity
  if (event.event !== "payment.captured" || payment?.status !== "captured" || !payment.id || !payment.order_id) return
  await settlePayment(payment.order_id, payment.id)
}
