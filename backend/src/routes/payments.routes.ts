import express, { Router } from "express"
import { webhook } from "../controllers/payments.controller"

/** Mounted ahead of the JSON body parser: the signature covers the exact bytes Razorpay sent. */
export const paymentsWebhookRouter = Router()

paymentsWebhookRouter.post("/webhook", express.raw({ type: "*/*" }), webhook)
