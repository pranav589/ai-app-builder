import { Router } from "express"
import { optionalUser, requireUser } from "../middleware/requireUser"
import { requireProjectOwnerIfNamed } from "../middleware/requireProjectOwner"
import * as backendController from "../controllers/backend.controller"

// Linking a creator's backend-provider account (/api/backend-providers/:provider/...).
export const backendProvidersRouter = Router()

backendProvidersRouter.get("/:provider/connect", requireUser, requireProjectOwnerIfNamed, backendController.connect)
backendProvidersRouter.get("/:provider/callback", optionalUser, backendController.callback)
