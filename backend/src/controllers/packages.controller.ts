import type { NextFunction, Request, Response } from "express"

import { previewModule } from "../services/packages/packages.service"
import { parsePackageRequest } from "../services/packages/spec"

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/**
 * One import of an added package, bundled for the preview. Public: it only serves packages already installed in the
 * cache (never installs), and the code is the same as npm's.
 */
export async function bundle(req: Request, res: Response, next: NextFunction) {
  try {
    const { name, version, spec } = req.query as Record<string, string | undefined>
    const parsed = name ? parsePackageRequest(name) : null
    if (!parsed || "error" in parsed || !version || !EXACT_VERSION.test(version) || !spec || !(spec === parsed.name || spec.startsWith(`${parsed.name}/`)) || spec.includes("..") || spec.includes("\\")) {
      res.status(400).json({ error: "Name, exact version and a specifier of that package are required." })
      return
    }
    const code = await previewModule(parsed.name, version, spec)
    if (code === null) {
      res.status(404).json({ error: "That package isn't available for the preview." })
      return
    }
    // Immutable: a version of a package never changes.
    res.type("application/javascript").set("Cache-Control", "public, max-age=31536000, immutable").send(code)
  } catch (err) {
    next(err)
  }
}
