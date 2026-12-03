import { Router } from "express"
import { requireUser } from "../middleware/requireUser"
import { getLedger } from "../controllers/credits.controller"

export const creditsRouter = Router()

creditsRouter.get("/ledger", requireUser, getLedger)
