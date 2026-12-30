import { Router } from "express"
import { requireUser } from "../middleware/requireUser"
import { requireTrustedOrigin } from "../middleware/origin"
import * as publicController from "../controllers/public.controller"

export const publicRouter = Router()

publicRouter.get("/projects", publicController.list)
publicRouter.get("/projects/:slug", publicController.getBySlug)
publicRouter.get("/templates", publicController.templates)
publicRouter.post("/projects/:slug/remix", requireUser, requireTrustedOrigin, publicController.remix)
