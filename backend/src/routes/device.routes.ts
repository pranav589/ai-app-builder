import express, { Router } from "express"
import * as deviceController from "../controllers/device.controller"

export const deviceRouter = Router()

/** Mounted at the root: a phone in development mode checks `<dev server>/status` before loading the bundle. */
export const packagerStatusRouter = Router()
packagerStatusRouter.get("/status", deviceController.packagerStatus)

/** Mounted ahead of the global body parser so a phone's report is read with a small limit of its own. */
export const deviceReportRouter = Router()
deviceReportRouter.post("/:projectId/errors", express.json({ limit: "16kb" }), deviceController.postDeviceError)

deviceRouter.get("/tendril-app", deviceController.getTendrilApp)
deviceRouter.get("/tendril-app/latest", deviceController.getTendrilAppLatest)
deviceRouter.get("/tendril-shell/manifest", deviceController.getShellManifest)
deviceRouter.get("/:projectId/open", deviceController.getOpen)
deviceRouter.get("/:projectId/manifest", deviceController.getManifest)
deviceRouter.get("/:projectId/metro/*path", deviceController.proxyMetro)
