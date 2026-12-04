import type { Request, Response, NextFunction } from "express"
import { handleUpdateWebhookEvent, listUpdates, publishUpdate } from "../services/publish/ota.service"
import { webhookBody } from "./publish.controller"

export async function listProjectUpdates(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await listUpdates(String(req.params.projectId)))
  } catch (err) {
    next(err)
  }
}

export async function publishProjectUpdate(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await publishUpdate(req.user!.id, String(req.params.projectId), req.body ?? {}))
  } catch (err) {
    next(err)
  }
}

export async function updateWebhook(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await handleUpdateWebhookEvent(webhookBody(req), String(req.headers["x-publish-signature"] || "")))
  } catch (err) {
    next(err)
  }
}
