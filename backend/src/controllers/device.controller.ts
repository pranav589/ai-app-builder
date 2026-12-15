import type { Request, Response, NextFunction } from "express"
import {
  getDeviceBuildStatus,
  stopDeviceBuild,
  getMetroLaneStatus,
  getPublicDeviceManifest,
  liveMetroPort,
  resumeLivePreview,
  startMetroLane,
  stopMetroLane,
  triggerDeviceBuild,
} from "../services/device/device.service"
import { connectedPhone } from "../services/device/phones"
import { clearDeviceErrors, listDeviceErrors, parseReport, recordDeviceError } from "../services/device/errors"
import { logTiming } from "@/lib/timing"
import { isPhoneMetroPath, proxyToMetro } from "../services/device/metro-proxy"
import type { DeviceManifestPlatform } from "../services/device/manifest"

function parsePlatform(req: Request): DeviceManifestPlatform {
  const header = String(req.headers["expo-platform"] || req.headers["exponent-platform"] || "").toLowerCase()
  return header === "ios" ? "ios" : "android"
}

export async function getMetroLane(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const status = await getMetroLaneStatus(req.user!.id, projectId)
    if (!status) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(status)
  } catch (err) {
    next(err)
  }
}

export async function postMetroLane(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const result = await startMetroLane(req.user!.id, projectId)
    if (!result) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function deleteMetroLane(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const result = await stopMetroLane(req.user!.id, projectId)
    if (!result) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function getDeviceBuild(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const host = req.headers.host
    const status = await getDeviceBuildStatus(req.user!.id, projectId, host)
    if (!status) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(status)
  } catch (err) {
    next(err)
  }
}

export async function postLivePreview(req: Request, res: Response, next: NextFunction) {
  try {
    const status = await resumeLivePreview(req.user!.id, String(req.params.projectId || ""), req.headers.host)
    if (!status) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(status)
  } catch (err) {
    next(err)
  }
}

export async function postDeviceBuild(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const platform = req.body?.platform === "ios" ? "ios" : "android"
    const result = await triggerDeviceBuild(req.user!.id, projectId, platform, req.headers.host)
    if (!result) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(result)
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

    logTiming(projectId, `device-manifest ${platform}`, 0, `live=${manifest.live}`)
    res.setHeader("expo-protocol-version", "0")
    res.setHeader("expo-sfv-version", "0")
    res.setHeader("cache-control", "private, max-age=0")
    res.setHeader("content-type", manifest.contentType)
    res.send(Buffer.from(manifest.body))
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

/** The live preview's bundle and assets, from the project's Metro (public like the manifest: Expo Go can't send a login). */
export async function proxyMetro(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    // The raw target (path and query) as the phone sent it: Metro parses asset paths out of the query itself.
    const prefix = `${req.baseUrl}/${encodeURIComponent(projectId)}/metro/`
    const target = req.originalUrl.startsWith(prefix) ? req.originalUrl.slice(prefix.length) : ""
    if (!isPhoneMetroPath(target)) {
      res.status(404).send("Not found.")
      return
    }
    proxyToMetro(req, res, await liveMetroPort(projectId, req.headers.host), target)
  } catch (err) {
    next(err)
  }
}

export async function deleteDeviceBuild(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const result = await stopDeviceBuild(req.user!.id, projectId, req.headers.host)
    if (!result) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    res.json(result)
  } catch (err) {
    next(err)
  }
}

/**
 * Metro's own answer to `GET /status`: React Native checks it at the dev server's root before loading a
 * development bundle and refuses to start without it. Each project's Metro is behind this server, so
 * this server answers for them; a Metro that can't start shows up as the bundle request failing instead.
 */
export function packagerStatus(_req: Request, res: Response) {
  res.type("text/plain").send("packager-status:running")
}
