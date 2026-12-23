import type { Request, Response, NextFunction } from "express"
import {
  getDeviceBuildStatus,
  stopDeviceBuild,
  getMetroLaneStatus,
  getOpenPage,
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
import { encodeManifest, type DeviceManifestPlatform } from "../services/device/manifest"
import { openPageHtml } from "../services/device/open-page"
import { tendrilAppDownloadUrl, tendrilAppLatest } from "../services/device/tendril-app"
import { getShellManifest as shellManifest } from "../services/device/tendril-shell"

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
    const found = await getPublicDeviceManifest(projectId, platform, req.headers.host)
    if (!found) {
      res.status(404).send("Not found.")
      return
    }

    logTiming(projectId, `device-manifest ${platform}`, 0, `live=${found.live}`)
    const { contentType, body } = encodeManifest(found.manifest, req.headers.accept)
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
