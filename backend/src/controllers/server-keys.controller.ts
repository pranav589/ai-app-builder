import type { NextFunction, Request, Response } from "express"

import { clearServerKey, getServerKeys, setServerKey } from "../services/app-backend/server-keys"

// The app's server keys (Integrations panel). A value is passed straight on to the app's backend and never echoed back.

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getServerKeys(String(req.params.projectId), req.user!.id))
  } catch (err) {
    next(err)
  }
}

export async function put(req: Request, res: Response, next: NextFunction) {
  try {
    const value = (req.body as { value?: unknown } | undefined)?.value
    if (typeof value !== "string") {
      res.status(400).json({ error: "Paste the key first." })
      return
    }
    res.json(await setServerKey(String(req.params.projectId), req.user!.id, String(req.params.name), value))
  } catch (err) {
    next(err)
  }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await clearServerKey(String(req.params.projectId), req.user!.id, String(req.params.name)))
  } catch (err) {
    next(err)
  }
}
