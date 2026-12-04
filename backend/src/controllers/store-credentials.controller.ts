import type { Request, Response, NextFunction } from "express"
import { deleteStoreCredential, listStoreCredentials, saveStoreCredential } from "../services/store-credentials/store-credentials.service"

export async function listCredentials(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ credentials: await listStoreCredentials(req.user!.id) })
  } catch (err) {
    next(err)
  }
}

export async function createCredential(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await saveStoreCredential(req.user!.id, req.body ?? {}))
  } catch (err) {
    next(err)
  }
}

export async function removeCredential(req: Request, res: Response, next: NextFunction) {
  try {
    await deleteStoreCredential(req.user!.id, String(req.params.credentialId))
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
