import type { Request, Response, NextFunction } from "express"
import fs from "node:fs"
import { getDevicePreview as devicePreview, getOpenPage, getPublicDeviceManifest, getRuntimeModules } from "../services/device/device.service"
import { connectedPhone } from "../services/device/phones"
import { clearDeviceErrors, listDeviceErrors, parseReport, recordDeviceError } from "../services/device/errors"
import { logTiming } from "@/lib/timing"
import { encodeManifest, type DeviceManifestPlatform } from "../services/device/manifest"
import { openPageHtml } from "../services/device/open-page"
import { tendrilAppDownloadUrl, tendrilAppLatest } from "../services/device/tendril-app"
import { getShellManifest as shellManifest } from "../services/device/tendril-shell"
import { packageAsset, runtimeFile } from "../services/device/runtime/files"

function parsePlatform(req: Request): DeviceManifestPlatform {
  const header = String(req.headers["expo-platform"] || req.headers["exponent-platform"] || "").toLowerCase()
  return header === "ios" ? "ios" : "android"
}

export async function getDevicePreview(req: Request, res: Response, next: NextFunction) {
  try {
    const status = await devicePreview(req.user!.id, String(req.params.projectId || ""), req.headers.host)
    if (!status) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(status)
  } catch (err) {
    next(err)
  }
}

/** The Tendril app's home screen, at an address that never changes. */
export async function getShellManifest(req: Request, res: Response, next: NextFunction) {
  try {
    const manifest = await shellManifest()
    if (!manifest) {
      res.status(404).send("Not found.")
      return
    }
    const { contentType, body } = encodeManifest(manifest, req.headers.accept)
    res.setHeader("expo-protocol-version", "0")
    res.setHeader("expo-sfv-version", "0")
    res.setHeader("cache-control", "private, max-age=0")
    res.setHeader("content-type", contentType)
    res.send(body)
  } catch (err) {
    next(err)
  }
}

export async function getManifest(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const platform = parsePlatform(req)
    const manifest = await getPublicDeviceManifest(projectId, platform, req.headers.host)
    if (!manifest) {
      res.status(404).send("Not found.")
      return
    }

    logTiming(projectId, `device-manifest ${platform}`, 0)
    const { contentType, body } = encodeManifest(manifest, req.headers.accept)
    res.setHeader("expo-protocol-version", "0")
    res.setHeader("expo-sfv-version", "0")
    res.setHeader("cache-control", "private, max-age=0")
    res.setHeader("content-type", contentType)
    res.send(body)
  } catch (err) {
    next(err)
  }
}

/** The page the QR code opens for an app Expo Go can't run. Public like the manifest it leads to. */
export async function getOpen(req: Request, res: Response, next: NextFunction) {
  try {
    const page = await getOpenPage(String(req.params.projectId || ""), req.headers.host)
    if (!page) {
      res.status(404).type("text/plain").send("Not found.")
      return
    }
    res.setHeader("cache-control", "no-store")
    res.type("html").send(openPageHtml({ ...page, missing: "missing" in req.query, iphone: /iPhone|iPad/.test(String(req.headers["user-agent"])) }))
  } catch (err) {
    next(err)
  }
}

/** Always the current Tendril app, so the link never changes. */
export async function getTendrilApp(_req: Request, res: Response, next: NextFunction) {
  try {
    res.setHeader("cache-control", "no-store")
    res.redirect(await tendrilAppDownloadUrl())
  } catch (err) {
    next(err)
  }
}

/** What an installed Tendril app downloads to update itself. */
export async function getTendrilAppLatest(_req: Request, res: Response, next: NextFunction) {
  try {
    res.setHeader("cache-control", "no-store")
    const latest = await tendrilAppLatest()
    if (!latest) {
      res.status(404).json({ error: "No Tendril app build is uploaded for this version yet." })
      return
    }
    res.json(latest)
  } catch (err) {
    next(err)
  }
}

/** An error from the phone preview. Public like the manifest (Expo Go can't send a login); the project id is the address. */
export async function postDeviceError(req: Request, res: Response, next: NextFunction) {
  try {
    const report = parseReport(req.body)
    if (!report) {
      res.status(400).json({ error: "Not an error report." })
      return
    }
    res.status((await recordDeviceError(String(req.params.projectId || ""), report)) ? 204 : 404).end()
  } catch (err) {
    next(err)
  }
}

/** The phone that has the project open right now, or null: the preview offers its size. */
export function getDevicePhone(req: Request, res: Response) {
  res.json({ phone: connectedPhone(req.project!.id) })
}

export async function getDeviceErrors(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ errors: await listDeviceErrors(req.project!.id) })
  } catch (err) {
    next(err)
  }
}

/** Clears every reported error, or just `?id=`. */
export async function deleteDeviceErrors(req: Request, res: Response, next: NextFunction) {
  try {
    const id = Number(req.query.id)
    await clearDeviceErrors(req.project!.id, Number.isInteger(id) && id > 0 ? id : undefined)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}

// The runtime and the shared install live under .device, which sendFile refuses by default as a dot-folder. Caching is
// set through sendFile, so it only applies to a file actually sent: a cached failure would outlive the fix.
const UNDER_DEVICE = { dotfiles: "allow" } as const

/** The phone runtime's bundle and assets. The version is in the path, so a phone may keep them for good. */
export function getRuntimeFile(req: Request, res: Response) {
  const rel = ([] as string[]).concat(req.params.path ?? []).join("/")
  const file = runtimeFile(String(req.params.version), String(req.params.platform), rel)
  if (!file) {
    res.status(404).send("Not found.")
    return
  }
  const forGood = { ...UNDER_DEVICE, maxAge: "365d", immutable: true }
  if (file.endsWith(".js") && fs.existsSync(`${file}.gz`) && req.acceptsEncodings("gzip")) {
    res.type("application/javascript").sendFile(`${file}.gz`, { ...forGood, headers: { "content-encoding": "gzip" } })
    return
  }
  res.sendFile(file, forGood)
}

/** A package file the app's code requires by name, such as a font. */
export function getRuntimeAsset(req: Request, res: Response) {
  const file = packageAsset(String(req.query.path ?? ""))
  if (!file) {
    res.status(404).send("Not found.")
    return
  }
  res.sendFile(file, { ...UNDER_DEVICE, maxAge: "1d" })
}

/** The project's code for a phone on the runtime. Public like the manifest: Expo Go can't send a login. */
export async function getModules(req: Request, res: Response, next: NextFunction) {
  try {
    const modules = await getRuntimeModules(String(req.params.projectId || ""), req.query.platform === "ios" ? "ios" : "android")
    if (!modules) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.setHeader("cache-control", "no-store")
    res.json(modules)
  } catch (err) {
    next(err)
  }
}
