import { Router } from "express"
import * as deviceController from "../controllers/device.controller"

export const deviceRouter = Router()

/** Mounted at the root: a phone in development mode checks `<dev server>/status` before loading the bundle. */
export const packagerStatusRouter = Router()
packagerStatusRouter.get("/status", deviceController.packagerStatus)

deviceRouter.get("/:projectId/manifest", deviceController.getManifest)
deviceRouter.get("/:projectId/metro/*path", deviceController.proxyMetro)
