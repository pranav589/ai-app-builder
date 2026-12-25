import { Router } from "express"

import * as packagesController from "../controllers/packages.controller"

export const packagesRouter = Router()

packagesRouter.get("/bundle", packagesController.bundle)
