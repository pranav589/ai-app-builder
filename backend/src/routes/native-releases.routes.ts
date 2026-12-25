import { Router } from "express"

import * as controller from "../controllers/native-releases.controller"
import { requireAdmin } from "../middleware/requireAdmin"
import { requireUser } from "../middleware/requireUser"

export const nativeReleasesRouter = Router()

// The build workflow's own call: authorised by a shared secret, before the signed-in routes.
nativeReleasesRouter.post("/callback", controller.callback)

nativeReleasesRouter.use(requireUser, requireAdmin)
nativeReleasesRouter.get("/", controller.list)
nativeReleasesRouter.post("/decision", controller.decision)
nativeReleasesRouter.post("/dispatch", controller.dispatch)
