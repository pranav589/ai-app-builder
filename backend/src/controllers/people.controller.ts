import type { NextFunction, Request, Response } from "express"

import { getPeople, givePersonRole, takePersonRole } from "../services/app-backend/people"

// Who has which role in the app (People panel).

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getPeople(String(req.params.projectId)))
  } catch (err) {
    next(err)
  }
}

export async function give(req: Request, res: Response, next: NextFunction) {
  try {
    const email = (req.body as { email?: unknown } | undefined)?.email
    if (typeof email !== "string") {
      res.status(400).json({ error: "Enter the email they signed up with." })
      return
    }
    res.json(await givePersonRole(String(req.params.projectId), String(req.params.role), email))
  } catch (err) {
    next(err)
  }
}

export async function take(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await takePersonRole(String(req.params.projectId), String(req.params.role), String(req.params.personId)))
  } catch (err) {
    next(err)
  }
}
