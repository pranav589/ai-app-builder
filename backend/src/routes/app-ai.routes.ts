import { Router } from "express"
import { answer } from "../controllers/app-ai.controller"

// Called by generated apps' server sides (not browsers), authenticated by the app's own token.
export const appAiRouter = Router()

appAiRouter.post("/:projectId", answer)
