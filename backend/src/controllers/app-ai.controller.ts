import type { NextFunction, Request, Response } from "express"

import { AppAiError, answerForApp } from "../services/app-ai/tendril-ai"
import { clearAppAi, getAppAi, setAppAi } from "../services/app-ai/ai-settings"
import { sseEvent, sseHeaders } from "../services/http/sse"

// Tendril's AI for generated apps: the app's server calls `answer` with its token; the creator manages the AI from the
// workspace's Integrations panel through the rest. A key is passed straight on to the app's backend, never echoed back.

export async function answer(req: Request, res: Response, next: NextFunction) {
  try {
    const answer = await answerForApp(String(req.params.projectId), req.headers.authorization, req.body)
    if ("text" in answer) res.json(answer)
    else await stream(res, answer.pieces)
  } catch (err) {
    next(err)
  }
}

async function stream(res: Response, pieces: AsyncIterable<string>) {
  const send = (event: Record<string, unknown>) => {
    if (!res.destroyed) res.write(sseEvent(event))
  }
  res.writeHead(200, sseHeaders)
  try {
    // To the end even after the app has gone: the owner is charged from the usage that comes last.
    for await (const text of pieces) send({ text })
    send({ done: true })
  } catch (err) {
    if (!(err instanceof AppAiError)) console.error("app AI stream failed", err)
    send(err instanceof AppAiError ? { error: err.code, message: err.message } : { error: "failed", message: "The AI request failed. Try again." })
  }
  res.end()
}

export async function get(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getAppAi(String(req.params.projectId), req.user!.id))
  } catch (err) {
    next(err)
  }
}

export async function put(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await setAppAi(String(req.params.projectId), req.user!.id, req.body))
  } catch (err) {
    next(err)
  }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await clearAppAi(String(req.params.projectId), req.user!.id))
  } catch (err) {
    next(err)
  }
}
