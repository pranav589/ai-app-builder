import type { NextFunction, Request, Response } from "express"

/** Runs after requireUser. ADMIN_EMAILS is a comma-separated list; unset means nobody is an admin. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const admins = (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  if (!req.user || !admins.includes(req.user.email.toLowerCase())) {
    res.status(403).json({ error: "Forbidden" })
    return
  }
  next()
}
