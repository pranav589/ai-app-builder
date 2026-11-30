import type { Request, Response, NextFunction } from "express"
import {
  getDeviceBuildStatus,
  stopDeviceBuild,
  getHotBundleFile,
  getMetroLaneStatus,
  getPublicDeviceManifest,
  startMetroLane,
  stopMetroLane,
  triggerDeviceBuild,
} from "../services/device/device.service"
import { logTiming } from "@/lib/timing"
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

    logTiming(projectId, `device-manifest ${platform}`, 0, `launch=${manifest.launchHash.slice(0, 8)} hot=${manifest.hot}`)
    res.setHeader("expo-protocol-version", "0")
    res.setHeader("expo-sfv-version", "0")
    res.setHeader("cache-control", "private, max-age=0")
    res.setHeader("content-type", manifest.contentType)
    res.send(Buffer.from(manifest.body))
  } catch (err) {
    next(err)
  }
}

export function getHotBundle(req: Request, res: Response) {
  const gz = getHotBundleFile(String(req.params.projectId || ""), String(req.params.hash || ""))
  if (!gz) {
    res.status(404).send("Not found.")
    return
  }
  // The hash names the content, so a phone may keep it forever; Expo Go verifies it against the manifest's own copy.
  res.setHeader("content-type", "application/javascript")
  res.setHeader("content-encoding", "gzip")
  res.setHeader("cache-control", "public, max-age=31536000, immutable")
  res.send(gz)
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
