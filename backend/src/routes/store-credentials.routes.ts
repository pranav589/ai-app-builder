import { Router } from "express"
import { requireUser } from "../middleware/requireUser"
import { requireTrustedOrigin, requireTrustedOriginJson } from "../middleware/origin"
import * as controller from "../controllers/store-credentials.controller"

export const storeCredentialsRouter = Router()

storeCredentialsRouter.get("/", requireUser, controller.listCredentials)
storeCredentialsRouter.post("/", requireUser, requireTrustedOriginJson, controller.createCredential)
storeCredentialsRouter.delete("/:credentialId", requireUser, requireTrustedOrigin, controller.removeCredential)
