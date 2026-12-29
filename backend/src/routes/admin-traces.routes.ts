import { Router } from "express"

import * as controller from "../controllers/admin-traces.controller"
import { requireAdmin } from "../middleware/requireAdmin"
import { requireUser } from "../middleware/requireUser"

export const adminTracesRouter = Router()

adminTracesRouter.use(requireUser, requireAdmin)
adminTracesRouter.get("/sessions", controller.sessions)
adminTracesRouter.get("/sessions/:projectId", controller.session)
adminTracesRouter.get("/spans/:spanId", controller.span)
adminTracesRouter.get("/stats", controller.stats)
