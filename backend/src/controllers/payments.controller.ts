import type { Request, Response, NextFunction } from "express"
import { confirmPayment, createOrder, handlePaymentWebhook } from "../services/payments/payments.service"
import { webhookBody } from "./publish.controller"

const text = (v: unknown) => (typeof v === "string" ? v : "")

export async function postOrder(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await createOrder(req.user!.id, req.body?.packId))
  } catch (err) {
    next(err)
  }
}

export async function postConfirm(req: Request, res: Response, next: NextFunction) {
  try {
    const { orderId, paymentId, signature } = req.body ?? {}
    await confirmPayment(req.user!.id, text(orderId), text(paymentId), text(signature))
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}

export async function webhook(req: Request, res: Response, next: NextFunction) {
  try {
    await handlePaymentWebhook(webhookBody(req), req.get("x-razorpay-signature") ?? null)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
