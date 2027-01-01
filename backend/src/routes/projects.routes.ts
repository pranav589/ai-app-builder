import { Router } from "express"
import multer from "multer"
import { requireUser } from "../middleware/requireUser"
import { requireProjectOwner } from "../middleware/requireProjectOwner"
import { requireTrustedOrigin, requireTrustedOriginJson } from "../middleware/origin"
import * as projectsController from "../controllers/projects.controller"
import * as agentController from "../controllers/agent.controller"
import * as versionsController from "../controllers/versions.controller"
import * as backendController from "../controllers/backend.controller"
import * as serverKeysController from "../controllers/server-keys.controller"
import * as peopleController from "../controllers/people.controller"
import * as appAiController from "../controllers/app-ai.controller"
import * as deviceController from "../controllers/device.controller"
import * as githubController from "../controllers/github.controller"
import * as publishController from "../controllers/publish.controller"
import * as exportController from "../controllers/export.controller"
import * as projectEventsController from "../controllers/project-events.controller"
import * as storeController from "../controllers/store.controller"
import * as otaController from "../controllers/ota.controller"
import * as submitController from "../controllers/submit.controller"
import { MAX_ASSET_BYTES, MAX_ASSETS } from "@app/shared/project-rules"

// Memory storage buffers every part before the controller runs, so these limits are what bound a request's memory:
// the assets plus the design file, each capped at the asset size. The controller's own count and size checks only run
// after everything is already in memory.
const upload = multer({ limits: { fileSize: MAX_ASSET_BYTES, files: MAX_ASSETS + 1, fields: 10, parts: MAX_ASSETS + 11 } })

// Store icon and splash: one PNG each, small enough to keep in memory.
const storeImage = multer({ limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5, parts: 6 } }).single("file")

export const projectsRouter = Router()

// Project lifecycle
projectsRouter.get("/", requireUser, projectsController.list)
projectsRouter.post("/", requireUser, requireTrustedOrigin, upload.fields([{ name: "assets" }, { name: "designDoc", maxCount: 1 }]), projectsController.create)
projectsRouter.patch("/:projectId", requireUser, requireTrustedOriginJson, projectsController.rename)
projectsRouter.delete("/:projectId", requireUser, requireTrustedOrigin, projectsController.deleteProject)
projectsRouter.post("/:projectId/duplicate", requireUser, requireTrustedOrigin, projectsController.duplicate)
projectsRouter.patch("/:projectId/visibility", requireUser, requireTrustedOriginJson, projectsController.setVisibility)
projectsRouter.put("/:projectId/design", requireUser, requireTrustedOriginJson, projectsController.setDesignDoc)
projectsRouter.get("/:projectId/preview", requireUser, projectsController.getPreview)
projectsRouter.get("/:projectId/workspace", requireUser, projectsController.getWorkspace)
projectsRouter.get("/:projectId/export/zip", requireUser, exportController.exportZip)

// Agent
projectsRouter.post("/:projectId/agent", requireUser, requireTrustedOriginJson, agentController.postAgent)
projectsRouter.post("/:projectId/canvas-edit", requireUser, requireTrustedOriginJson, agentController.canvasEdit)
projectsRouter.patch("/:projectId/theme", requireUser, requireTrustedOriginJson, agentController.theme)
projectsRouter.post("/:projectId/device-errors/:errorId/fix", requireUser, requireTrustedOriginJson, agentController.fixDeviceError)
projectsRouter.post("/:projectId/repair", requireUser, requireTrustedOriginJson, agentController.repair)

// Versions
projectsRouter.get("/:projectId/versions", requireUser, versionsController.list)
projectsRouter.get("/:projectId/versions/:version/diff", requireUser, versionsController.diff)
projectsRouter.post("/:projectId/versions/:version/restore", requireUser, requireTrustedOrigin, versionsController.restore)
projectsRouter.post("/:projectId/messages/:messageId/undo", requireUser, requireTrustedOrigin, versionsController.undo)

// App backend (whichever provider it is on)
projectsRouter.get("/:projectId/backend", requireUser, requireProjectOwner, backendController.getBackend)
projectsRouter.delete("/:projectId/backend", requireUser, requireTrustedOriginJson, requireProjectOwner, backendController.deleteBackend)
projectsRouter.post("/:projectId/backend/data", requireUser, requireTrustedOriginJson, requireProjectOwner, backendController.postBackendData)
// Keys the app's server side reads, kept in its backend's secret store (manifest server.secrets)
projectsRouter.get("/:projectId/server-keys", requireUser, requireProjectOwner, serverKeysController.list)
projectsRouter.put("/:projectId/server-keys/:name", requireUser, requireTrustedOriginJson, requireProjectOwner, serverKeysController.put)
projectsRouter.delete("/:projectId/server-keys/:name", requireUser, requireTrustedOrigin, requireProjectOwner, serverKeysController.remove)
// Who has which of the app's roles, kept in its backend (data model roles)
projectsRouter.get("/:projectId/people", requireUser, requireProjectOwner, peopleController.list)
projectsRouter.post("/:projectId/people/:role", requireUser, requireTrustedOriginJson, requireProjectOwner, peopleController.give)
projectsRouter.delete("/:projectId/people/:role/:personId", requireUser, requireTrustedOrigin, requireProjectOwner, peopleController.take)
projectsRouter.get("/:projectId/ai", requireUser, requireProjectOwner, appAiController.get)
projectsRouter.put("/:projectId/ai", requireUser, requireTrustedOriginJson, requireProjectOwner, appAiController.put)
projectsRouter.delete("/:projectId/ai", requireUser, requireTrustedOrigin, requireProjectOwner, appAiController.remove)

// Device preview
projectsRouter.get("/:projectId/device-preview", requireUser, deviceController.getDevicePreview)
projectsRouter.get("/:projectId/device-phone", requireUser, requireProjectOwner, deviceController.getDevicePhone)
projectsRouter.get("/:projectId/device-errors", requireUser, requireProjectOwner, deviceController.getDeviceErrors)
projectsRouter.delete("/:projectId/device-errors", requireUser, requireTrustedOrigin, requireProjectOwner, deviceController.deleteDeviceErrors)

// Build / deploy status push (SSE)
projectsRouter.get("/:projectId/status-stream", requireUser, requireProjectOwner, projectEventsController.streamProjectStatus)

// GitHub
projectsRouter.post("/import/github", requireUser, requireTrustedOriginJson, githubController.importRepo)
projectsRouter.get("/:projectId/github", requireUser, githubController.getLink)
projectsRouter.post("/:projectId/github/push", requireUser, requireTrustedOriginJson, githubController.push)
projectsRouter.post("/:projectId/github/pull", requireUser, requireTrustedOrigin, requireProjectOwner, githubController.pull)

// Publish
projectsRouter.post("/:projectId/publish", requireUser, requireTrustedOriginJson, publishController.publishNative)
projectsRouter.get("/:projectId/security-report", requireUser, requireProjectOwner, publishController.securityReport)
projectsRouter.get("/:projectId/builds", requireUser, requireProjectOwner, publishController.listProjectBuilds)
projectsRouter.get("/:projectId/updates", requireUser, requireProjectOwner, otaController.listProjectUpdates)
projectsRouter.post("/:projectId/updates", requireUser, requireTrustedOriginJson, requireProjectOwner, otaController.publishProjectUpdate)
projectsRouter.get("/:projectId/submissions", requireUser, requireProjectOwner, submitController.listProjectSubmissions)
projectsRouter.post("/:projectId/builds/:buildId/submit", requireUser, requireTrustedOriginJson, requireProjectOwner, submitController.submitProjectBuild)
projectsRouter.get("/:projectId/store-settings", requireUser, requireProjectOwner, storeController.getSettings)
projectsRouter.put("/:projectId/store-settings", requireUser, requireTrustedOriginJson, requireProjectOwner, storeController.putSettings)
projectsRouter.post("/:projectId/store-settings/icon", requireUser, requireTrustedOrigin, requireProjectOwner, storeImage, storeController.uploadImage("icon"))
projectsRouter.post("/:projectId/store-settings/splash", requireUser, requireTrustedOrigin, requireProjectOwner, storeImage, storeController.uploadImage("splash"))
projectsRouter.post("/:projectId/store-settings/test-push", requireUser, requireTrustedOrigin, requireProjectOwner, storeController.testPush)
projectsRouter.post("/:projectId/builds/:buildId/retry", requireUser, requireTrustedOriginJson, publishController.retryProjectBuild)
projectsRouter.post("/:projectId/builds/:buildId/stop", requireUser, requireTrustedOriginJson, requireProjectOwner, publishController.stopProjectBuild)
projectsRouter.get("/:projectId/publish/web", requireUser, requireProjectOwner, publishController.getWebDeploy)
projectsRouter.post("/:projectId/publish/web", requireUser, requireTrustedOriginJson, publishController.triggerWebDeploy)
projectsRouter.delete("/:projectId/publish/web", requireUser, requireTrustedOrigin, requireProjectOwner, publishController.stopWebDeploy)
