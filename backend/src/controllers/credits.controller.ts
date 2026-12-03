import type { Request, Response, NextFunction } from "express"
import { listLedger } from "../services/credits/ledger"

const positiveInt = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

export async function getLedger(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await listLedger(req.user!.id, { before: positiveInt(req.query.cursor), limit: positiveInt(req.query.limit) }))
  } catch (err) {
    next(err)
  }
}
