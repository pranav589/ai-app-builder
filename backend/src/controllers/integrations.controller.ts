import type { Request, Response, NextFunction } from "express"
import { disconnectIntegration, getIntegrations } from "../services/integrations/integrations.service"

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getIntegrations(req.user!.id))
  } catch (err) {
    next(err)
  }
}

export async function disconnect(req: Request, res: Response, next: NextFunction) {
  try {
    await disconnectIntegration(req.user!.id, String(req.params.integrationId || ""))
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
