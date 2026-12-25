import type { Request, Response, NextFunction } from "express"
import type { StoreSettingsUpdate } from "@app/shared/api-types"
import { getStoreSettings, saveStoreImage, updateStoreSettings, type StoreImageKind } from "../services/store/store-settings.service"
import { sendTestPush } from "../services/store/test-push"

export async function getSettings(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getStoreSettings(String(req.params.projectId), req.user!.id))
  } catch (err) {
    next(err)
  }
}

const optionalString = (v: unknown) => (typeof v === "string" ? v : undefined)

export async function putSettings(req: Request, res: Response, next: NextFunction) {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const permissionText = body.permissionText && typeof body.permissionText === "object" ? (body.permissionText as Record<string, string>) : undefined
    const input: StoreSettingsUpdate = {
      displayName: optionalString(body.displayName),
      privacyUrl: optionalString(body.privacyUrl),
      supportUrl: optionalString(body.supportUrl),
      splashBackground: optionalString(body.splashBackground),
      bundleId: optionalString(body.bundleId),
      googleServices: optionalString(body.googleServices),
      permissionText,
    }
    res.json(await updateStoreSettings(String(req.params.projectId), req.user!.id, input))
  } catch (err) {
    next(err)
  }
}

/** POST .../store-settings/icon or .../splash, multipart with one `file`. */
export const uploadImage = (kind: StoreImageKind) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "Choose a PNG file to upload." })
      return
    }
    const { warning } = await saveStoreImage(String(req.params.projectId), kind, req.file.buffer)
    res.json({ settings: await getStoreSettings(String(req.params.projectId), req.user!.id), warning })
  } catch (err) {
    next(err)
  }
}

/** POST .../store-settings/test-push: a push to the creator's phone running the published app. */
export async function testPush(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await sendTestPush(String(req.params.projectId), req.user!.id))
  } catch (err) {
    next(err)
  }
}
