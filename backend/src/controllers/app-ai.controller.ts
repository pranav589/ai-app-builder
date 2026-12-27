import type { NextFunction, Request, Response } from "express"

import { answerForApp } from "../services/app-ai/tendril-ai"
import { clearAppAi, getAppAi, setAppAi } from "../services/app-ai/ai-settings"

// Tendril's AI for generated apps: the app's server calls `answer` with its token; the creator manages the AI from the
// workspace's Integrations panel through the rest. A key is passed straight on to the app's backend, never echoed back.

export async function answer(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await answerForApp(String(req.params.projectId), req.headers.authorization, req.body))
  } catch (err) {
    next(err)
  }
}

export async function get(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getAppAi(String(req.params.projectId), req.user!.id))
  } catch (err) {
    next(err)
  }
}

export async function put(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await setAppAi(String(req.params.projectId), req.user!.id, req.body))
  } catch (err) {
    next(err)
  }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await clearAppAi(String(req.params.projectId), req.user!.id))
  } catch (err) {
    next(err)
  }
}
