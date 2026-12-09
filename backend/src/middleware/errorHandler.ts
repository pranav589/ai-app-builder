import type { Request, Response, NextFunction } from "express"
import multer from "multer"
import { ServiceUnavailableError } from "../services/current-user"
import { AppBackendError } from "../services/app-backend/contract"
import { reportError } from "../services/ops/monitoring"

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    return next(err)
  }

  if (err instanceof ServiceUnavailableError) {
    res.status(503).json({ error: err.message || "Service unavailable" })
    return
  }

  if (err instanceof multer.MulterError) {
    const tooLarge = err.code === "LIMIT_FILE_SIZE"
    const tooMany = err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_PART_COUNT"
    res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "A file is too large." : tooMany ? "Too many files attached." : "That upload isn't valid." })
    return
  }

  if (err instanceof AppBackendError) {
    res.status(err.status || 400).json({ error: err.message })
    return
  }

  const anyErr = err as Record<string, unknown>
  if (typeof anyErr?.status === "number" && anyErr.status >= 400 && anyErr.status < 600) {
    // Errors carrying a machine-readable code keep the { error: code, message } shape the
    // UI and API clients had before the split; plain ones answer { error: message }.
    if (typeof anyErr.code === "string") {
      res.status(anyErr.status).json({ error: anyErr.code, message: String(anyErr.message || "Error") })
      return
    }
    res.status(anyErr.status).json({ error: String(anyErr.message || "Error") })
    return
  }

  // Never echo an unexpected failure's message: it can carry database or credential details.
  console.error("Unhandled error:", err)
  reportError(err)
  res.status(500).json({ error: "Internal Server Error" })
}
