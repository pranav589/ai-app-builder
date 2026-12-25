import { timingSafeEqual } from "node:crypto"
import type { NextFunction, Request, Response } from "express"
import { dispatchRelease } from "../services/native-releases/dispatch"
import { decide, finishBuild, listRequests } from "../services/native-releases/releases"

const bad = (res: Response, error: string) => void res.status(400).json({ error })

export async function list(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ requests: await listRequests() })
  } catch (err) {
    next(err)
  }
}

export async function decision(req: Request, res: Response, next: NextFunction) {
  try {
    const { name, decision } = req.body as { name?: unknown; decision?: unknown }
    if (typeof name !== "string" || (decision !== "approved" && decision !== "rejected")) return bad(res, "Send a package name and a decision: approved or rejected.")
    if (!(await decide(name, decision))) return void res.status(404).json({ error: "No such package waiting, or it is already in a build." })
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}

export async function dispatch(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ started: await dispatchRelease() })
  } catch (err) {
    next(err)
  }
}

const sameSecret = (given: string, expected: string) => given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))

/** Called by the build workflow with NATIVE_RELEASE_SECRET, not by a signed-in person. */
export async function callback(req: Request, res: Response, next: NextFunction) {
  try {
    const secret = process.env.NATIVE_RELEASE_SECRET
    const given = (req.headers.authorization ?? "").replace(/^Bearer /, "")
    if (!secret || !sameSecret(given, secret)) return void res.status(401).json({ error: "Unauthorized" })
    const { since, ok } = req.body as { since?: unknown; ok?: unknown }
    if (!Number.isInteger(since) || typeof ok !== "boolean") return bad(res, "Send the build's version (since) and whether it succeeded (ok).")
    await finishBuild(since as number, ok)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
