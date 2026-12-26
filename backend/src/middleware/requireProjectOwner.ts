import type { Request, Response, NextFunction } from "express"
import { getProjectForUser } from "@/db/projects"

declare global {
  namespace Express {
    interface Request {
      /** Set by requireProjectOwner once the project is confirmed to belong to req.user. */
      project?: { id: string; status: string | null; previewScreens: unknown }
    }
  }
}

/**
 * Confirms the signed-in user owns the project named by req.params.projectId or
 * req.query.projectId (in that order), 404-ing otherwise. Must run after requireUser.
 */
export async function requireProjectOwner(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || req.query.projectId || "")
    if (!projectId) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    const project = await getProjectForUser(projectId, req.user!.id)
    if (!project) {
      res.status(404).json({ error: "Project not found." })
      return
    }
    req.project = project
    next()
  } catch (err) {
    next(err)
  }
}

/** requireProjectOwner, but only when a project is named: a connect flow may start from a project or from the account's own pages. */
export function requireProjectOwnerIfNamed(req: Request, res: Response, next: NextFunction) {
  if (req.params.projectId || req.query.projectId) return requireProjectOwner(req, res, next)
  next()
}
