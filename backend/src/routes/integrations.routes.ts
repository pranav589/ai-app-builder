import { Router } from "express"
import { requireUser } from "../middleware/requireUser"
import { requireTrustedOrigin } from "../middleware/origin"
import * as integrationsController from "../controllers/integrations.controller"

export const integrationsRouter = Router()

integrationsRouter.get("/", requireUser, integrationsController.list)
integrationsRouter.delete("/:integrationId", requireUser, requireTrustedOrigin, integrationsController.disconnect)
