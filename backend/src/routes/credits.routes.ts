import { Router } from "express"
import { requireUser } from "../middleware/requireUser"
import { requireTrustedOriginJson } from "../middleware/origin"
import { getLedger } from "../controllers/credits.controller"
import { postConfirm, postOrder } from "../controllers/payments.controller"

export const creditsRouter = Router()

creditsRouter.get("/ledger", requireUser, getLedger)
creditsRouter.post("/orders", requireUser, requireTrustedOriginJson, postOrder)
creditsRouter.post("/confirm", requireUser, requireTrustedOriginJson, postConfirm)
