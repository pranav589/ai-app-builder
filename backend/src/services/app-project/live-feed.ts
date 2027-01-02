// The live feed module ("live-feed/index.ts"), an optional platform file: shared/app-project/prune.ts drops it from an
// app that doesn't read one. A public feed (a price that changes every second) pushes its messages over a WebSocket
// ("wss://") or as server-sent events ("https://"). App code never opens either itself: reconnecting, stopping in the
// background and not redrawing for every message are the same for all of them, and easy to get wrong.

import { LIVE_FEED_PATH } from "@app/shared/app-project/live-feed"

export { LIVE_FEED_PATH }

export const LIVE_FEED_SOURCE = `// Platform module: a public feed that keeps sending. Import, never rewrite.
import { useEffect, useRef, useState } from "react"
import { AppState, Platform } from "react-native"
import "@/kit/net"

// #region props
export type LiveFeedOptions<Data, Message> = {
  /** What to show from before the first message: null, [] or {}. */
  initial: Data
  /** The new data once a message arrived. Return data itself for a message that doesn't matter. Message is parsed JSON, or text when it isn't JSON. */
  on: (data: Data, message: Message) => Data
  /** Sent each time the connection opens, for a feed that waits to be asked. */
  subscribe?: string | object
  /** For a list: after a message that changed the data, skip the rest for this many ms, so people can read it. Never for a latest value, which should be the newest. */
  pace?: number
}
export type LiveFeed<Data> = {
  data: Data
  /** Nothing has arrived yet. */
  isLoading: boolean
  /** Connected now. When false after data came, what is shown is the last known. */
  isLive: boolean
  /** Set while nothing could be read at all; it keeps trying by itself. */
  error: Error | null
}
// useLiveFeed<Data, Message>(url: string | null, options: LiveFeedOptions<Data, Message>): LiveFeed<Data>
// Reads a public feed while the app is open; null as the url reads nothing.
// #endregion props

/** However fast a feed is, screens redraw at most this often. */
const SHOW_EVERY_MS = 250
const RETRY_MS = 1000
const RETRY_MAX_MS = 30_000
/**
 * A phone that lost its network isn't told: the connection stays open and silent. After this long without a word it is
 * made again; twice as long each time, so a feed that is simply slow is soon left alone. A run of messages resets it.
 */
const QUIET_MS = 15_000
const QUIET_MAX_MS = 300_000
const STEADY = 30
/** More than this without a whole event isn't a feed. */
const MAX_BUFFER = 1_000_000

// On Android a connection that died with the network would be used again for every new try, unless it is kept for one
// request. A browser sets this itself.
const HEADERS: Record<string, string> = { Accept: "text/event-stream", ...(Platform.OS === "web" ? {} : { Connection: "close" }) }

type Connection = { opened: () => void; heard: (text: string) => void; /** Anything came, also what isn't a message. */ alive: () => void; lost: () => void }

// Phones have both, but React Native's types know neither.
type StreamedAnswer = { body?: { getReader?: () => { read(): Promise<{ done: boolean; value?: Uint8Array }> } } }
declare const TextDecoder: new () => { decode(bytes?: Uint8Array, options?: { stream?: boolean }): string }

function openSocket(url: string, hello: string | undefined, { opened, heard, alive, lost }: Connection): () => void {
  const socket = new WebSocket(url)
  socket.onopen = () => {
    if (hello !== undefined) socket.send(hello)
    opened()
  }
  socket.onmessage = (e: { data?: unknown }) => {
    alive()
    if (typeof e.data === "string") heard(e.data)
  }
  socket.onerror = lost
  socket.onclose = lost
  return () => {
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
    socket.close()
  }
}

function openStream(url: string, { opened, heard, alive, lost }: Connection): () => void {
  const abort = new AbortController()
  let over = false
  const read = async () => {
    const response = await fetch(url, { headers: HEADERS, signal: abort.signal })
    const reader = response.ok ? (response as unknown as StreamedAnswer).body?.getReader?.() : undefined
    if (!reader || over) return
    opened()
    const decoder = new TextDecoder()
    let buffer = ""
    for (;;) {
      const { done, value } = await reader.read()
      if (done || over || buffer.length > MAX_BUFFER) return
      alive()
      const events = (buffer + decoder.decode(value, { stream: true })).split(/\\r?\\n\\r?\\n/)
      buffer = events.pop() ?? ""
      for (const event of events) {
        const lines = event.split(/\\r?\\n/).filter((line) => line.startsWith("data:"))
        if (lines.length && !over) heard(lines.map((line) => line.slice(5).replace(/^ /, "")).join("\\n"))
      }
    }
  }
  const ended = () => {
    if (!over) lost()
  }
  read().then(ended, ended)
  return () => {
    over = true
    abort.abort()
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

type View<Data> = { source: string; data: Data; started: boolean; isLive: boolean; error: Error | null }

/** Reads a public feed while the app is open. */
export function useLiveFeed<Data, Message = unknown>(url: string | null, { initial, on, subscribe, pace = 0 }: LiveFeedOptions<Data, Message>): LiveFeed<Data> {
  const hello = subscribe === undefined || typeof subscribe === "string" ? subscribe : JSON.stringify(subscribe)
  const source = url + " " + (hello ?? "")
  const [view, setView] = useState<View<Data> | null>(null)
  const latest = useRef({ initial, on })
  useEffect(() => {
    latest.current = { initial, on }
  }, [initial, on])

  useEffect(() => {
    if (!url) return
    let data = latest.current.initial
    let started = false
    let isLive = false
    let error: Error | null = null
    let tries = 0
    let close: (() => void) | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let drawing: ReturnType<typeof setTimeout> | undefined
    let watch: ReturnType<typeof setInterval> | undefined
    let lastHeard = 0
    let patience = QUIET_MS
    let steady = 0
    let taken = 0

    const show = () => {
      drawing ??= setTimeout(() => {
        drawing = undefined
        setView({ source, data, started, isLive, error })
      }, SHOW_EVERY_MS)
    }
    const stop = () => {
      clearTimeout(retry)
      clearInterval(watch)
      retry = undefined
      close?.()
      close = undefined
      isLive = false
    }
    const lost = () => {
      const wasOpen = isLive
      stop()
      // Open and silent isn't out of reach: it may have had nothing to say yet.
      if (!started && !wasOpen) error = new Error("Couldn't reach the live data. Trying again…")
      // Spread out, so everyone's phone doesn't come back in the same second.
      retry = setTimeout(start, Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** tries++) * (0.75 + Math.random() / 2))
      show()
    }
    const connection: Connection = {
      opened: () => {
        isLive = true
        error = null
        show()
      },
      alive: () => {
        lastHeard = Date.now()
        if (++steady >= STEADY) patience = QUIET_MS
      },
      heard: (text) => {
        if (pace && Date.now() - taken < pace) return
        let next = data
        try {
          next = latest.current.on(data, parsed(text) as Message)
        } catch (e) {
          // One odd message must not end the feed.
          if (__DEV__) console.warn("live feed: a message couldn't be read", e)
        }
        if (next === data) return
        taken = Date.now()
        data = next
        started = true
        error = null
        tries = 0
        show()
      },
      lost,
    }
    function start() {
      if (close || !url) return
      retry = undefined
      lastHeard = Date.now()
      steady = 0
      watch = setInterval(() => {
        // One that hasn't even opened isn't slow, it is stuck.
        if (Date.now() - lastHeard < (isLive ? patience : QUIET_MS)) return
        if (isLive) patience = Math.min(QUIET_MAX_MS, patience * 2)
        lost()
      }, QUIET_MS / 3)
      try {
        close = url.startsWith("wss:") ? openSocket(url, hello, connection) : openStream(url, connection)
      } catch {
        lost()
      }
    }

    if (AppState.currentState !== "background") start()
    const states = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        if (!close) {
          stop()
          start()
        }
      } else if (state === "background") {
        stop()
        show()
      }
    })
    return () => {
      states.remove()
      stop()
      clearTimeout(drawing)
    }
  }, [url, hello, source, pace])

  // A feed that was just changed starts empty, not with the last one's data.
  const now = view?.source === source ? view : { data: initial, started: false, isLive: false, error: null }
  return { data: now.data, isLoading: !!url && !now.started && !now.error, isLive: now.isLive, error: now.error }
}
`
