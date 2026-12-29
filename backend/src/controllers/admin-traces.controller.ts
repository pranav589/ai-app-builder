import type { NextFunction, Request, Response } from "express"
import { listSessions, sessionDetail, spanDetail, traceStats } from "../services/tracing/read"

const MAX_PAGE = 1000
const MAX_DAYS = 90

const numberIn = (value: unknown, fallback: number, max: number) => {
  const n = Math.floor(Number(value))
  return n >= 1 ? Math.min(n, max) : fallback
}

export async function sessions(req: Request, res: Response, next: NextFunction) {
  try {
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : ""
    res.json(await listSessions(search, numberIn(req.query.page, 1, MAX_PAGE)))
  } catch (err) {
    next(err)
  }
}

export async function session(req: Request, res: Response, next: NextFunction) {
  try {
    const detail = await sessionDetail(String(req.params.projectId))
    if (!detail) return void res.status(404).json({ error: "No traces for this project." })
    res.json(detail)
  } catch (err) {
    next(err)
  }
}

export async function span(req: Request, res: Response, next: NextFunction) {
  try {
    const detail = await spanDetail(String(req.params.spanId))
    if (!detail) return void res.status(404).json({ error: "No such span." })
    res.json(detail)
  } catch (err) {
    next(err)
  }
}

export async function stats(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await traceStats(numberIn(req.query.days, 7, MAX_DAYS)))
  } catch (err) {
    next(err)
  }
}
