import express, { Router } from "express"
import * as deviceController from "../controllers/device.controller"

export const deviceRouter = Router()

/** Mounted ahead of the global body parser so a phone's report is read with a small limit of its own. */
export const deviceReportRouter = Router()
deviceReportRouter.post("/:projectId/errors", express.json({ limit: "16kb" }), deviceController.postDeviceError)

// Before the project routes: "runtime" is not a project id.
deviceRouter.get("/runtime/asset", deviceController.getRuntimeAsset)
deviceRouter.get("/runtime/:version/:platform/*path", deviceController.getRuntimeFile)
deviceRouter.get("/tendril-app", deviceController.getTendrilApp)
deviceRouter.get("/tendril-app/latest", deviceController.getTendrilAppLatest)
deviceRouter.get("/tendril-shell/manifest", deviceController.getShellManifest)
deviceRouter.get("/:projectId/open", deviceController.getOpen)
deviceRouter.get("/:projectId/manifest", deviceController.getManifest)
deviceRouter.get("/:projectId/modules", deviceController.getModules)
