// Records every model call where they all pass through: the gateway client's fetch (agent/config.ts). It keeps
// references to what was sent and received; the writer does the parsing.

import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"

import { currentScope } from "./context"
import { enqueue, tracingOn, type ModelCall } from "./queue"

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const queuedAt = new AsyncLocalStorage<number>()

/** Goes outside the call limiter, so `traceFetch` inside it can tell how long a call waited for a slot. */
export const stampQueued = (next: Fetch): Fetch => (input, init) => (tracingOn() ? queuedAt.run(Date.now(), () => next(input, init)) : next(input, init))

/** The first chunk that carries the reply itself, not the stream's opening. */
const CONTENT = /"content":"[^"]|"tool_calls"/

/** Goes inside the limiter, around the fetch that reaches the gateway. The response reaches the caller unchanged. */
export function traceFetch(base: Fetch): Fetch {
  return async (input, init) => {
    const scope = currentScope()
    if (!scope || !tracingOn() || typeof init?.body !== "string") return base(input, init)
    const started = Date.now()
    const queued = queuedAt.getStore()
    const call: ModelCall = {
      id: randomUUID(),
      projectId: scope.projectId,
      turnId: scope.turnId,
      parentId: scope.spanId,
      kind: "llm",
      name: scope.agent ?? "model call",
      status: "ok",
      startedAt: started,
      queueMs: queued === undefined ? undefined : started - queued,
      request: init.body,
      reply: [],
    }
    let done = false
    const finish = (error?: unknown) => {
      if (done) return
      done = true
      if (error !== undefined) Object.assign(call, { status: "error", error: (error instanceof Error ? error.message : String(error)).slice(0, 2000) })
      call.durationMs = Date.now() - started
      enqueue({ type: "model", span: call })
    }

    let res: Response
    try {
      res = await base(input, init)
    } catch (e) {
      finish(e)
      throw e
    }
    if (!res.body) {
      finish(res.ok ? undefined : `HTTP ${res.status}`)
      return res
    }
    // A reply that isn't streamed arrives whole, so it has no first token to time.
    const streamed = /"stream":true/.test(call.request)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = await reader.read()
          if (chunk.done) {
            controller.close()
            finish(res.ok ? undefined : `HTTP ${res.status}`)
            return
          }
          call.reply.push(chunk.value)
          if (streamed && call.firstTokenMs === undefined && CONTENT.test(decoder.decode(chunk.value, { stream: true }))) call.firstTokenMs = Date.now() - started
          controller.enqueue(chunk.value)
        } catch (e) {
          controller.error(e)
          finish(e)
        }
      },
      cancel(reason) {
        // The agents SDK stops reading once a tool-calling reply is complete: not a failure.
        finish()
        return reader.cancel(reason)
      },
    })
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
  }
}
