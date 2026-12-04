import type { Request, Response, NextFunction } from "express"
import { handleSubmitWebhookEvent, listSubmissions, submitBuild } from "../services/publish/submit.service"
import { webhookBody } from "./publish.controller"

export async function listProjectSubmissions(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await listSubmissions(String(req.params.projectId)))
  } catch (err) {
    next(err)
  }
}

export async function submitProjectBuild(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await submitBuild(req.user!.id, String(req.params.projectId), String(req.params.buildId), req.body ?? {}))
  } catch (err) {
    next(err)
  }
}

export async function submitWebhook(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await handleSubmitWebhookEvent(webhookBody(req), String(req.headers["x-publish-signature"] || "")))
  } catch (err) {
    next(err)
  }
}
