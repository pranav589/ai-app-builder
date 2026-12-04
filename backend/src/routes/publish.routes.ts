import { Router } from "express"
import express from "express"
import * as publishController from "../controllers/publish.controller"
import * as otaController from "../controllers/ota.controller"

export const publishRouter = Router()

publishRouter.post("/webhook", express.raw({ type: "*/*" }), publishController.webhook)
publishRouter.post("/web-webhook", express.raw({ type: "*/*" }), publishController.webWebhook)
publishRouter.post("/update-webhook", express.raw({ type: "*/*" }), otaController.updateWebhook)
