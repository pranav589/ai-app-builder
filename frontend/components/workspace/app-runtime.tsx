"use client"

import * as React from "react"

import type { BackendConfig } from "@app/shared/app-runtime/app-doc"
import { emptyDataModel, type DataModel } from "@app/shared/app-runtime/data-model"
import type { AppTheme } from "@app/shared/app-runtime/theme"
import { previewFontCss, previewSystemFontCss } from "@app/shared/app-project/fonts"
import { compileForPreview, projectExports, type ProjectFiles } from "@app/shared/app-project/project"
import { defaultDevice, deviceMetrics } from "@app/shared/preview/devices"
import { BackendError, createBackend, type AppBackend } from "@/lib/backend"
import { usePackageBundles } from "@/hooks/use-package-bundles"
import { forgetPermissions } from "./preview-permissions"
import {
  BRIDGE_TAG,
  type ElementEdit,
  type DeviceMetrics,
  type FrameConfig,
  type FrameMessage,
  type HostMessage,
  type PlannedRoute,
  type PreviewMode,
  type RuntimeSnapshot,
  type SelectedElement,
} from "@app/shared/preview/protocol"

// The host side of the preview. Every frame (canvas screens and the
// interactive preview) runs the generated React Native app on
// react-native-web and registers here. This provider:
// - compiles the project's files (Sucrase) and ships them to every frame,
//   so a finished screen or edited component shows up everywhere at once,
// - pushes theme changes live (no rebuild, no reload),
// - answers data, auth and storage calls through the configured backend,
//   and pushes data changes to every frame,
// - hands native UI requests (alerts, share sheet, Face ID...) to the frame's owner.

export type FrameHandlers = {
  /** ui.* and native calls. Resolve with what the app should get back. */
  onNative?: (method: string, args: Record<string, unknown>) => Promise<unknown>
  onRoute?: (pathname: string) => void
  onError?: (message: string, file?: string) => void
  onSelectElement?: (el: SelectedElement) => void
  onSelectMany?: (group: SelectedGroup) => void
  onDeselectElement?: () => void
  onElementDrag?: (dragging: boolean) => void
  onShift?: (held: boolean) => void
  onElementEdits?: (edits: ElementEdit[], step: string) => void
  onUndo?: () => void
  onRedo?: () => void
  onElementRect?: (eid: string, rect: SelectedElement["rect"]) => void
}

/** Several elements selected together, and the box around them. */
export type SelectedGroup = { count: number; rect: SelectedElement["rect"] }

type Entry = { handlers: React.RefObject<FrameHandlers>; mode: PreviewMode }

export type FrameHandle = { send: (msg: HostMessage) => void }

type RuntimeContextValue = {
  appId: string
  theme: AppTheme | null
  register: (win: Window, handlers: React.RefObject<FrameHandlers>, mode: PreviewMode) => () => void
  post: (win: Window, msg: HostMessage) => void
  /** Latest values, sent to a frame when it starts. */
  latest: React.RefObject<{ modules: Record<string, string>; planned: PlannedRoute[]; snapshot: RuntimeSnapshot; theme: AppTheme | null; themes: AppTheme[] }>
  resetData: () => Promise<void>
  /** The role the preview runs the app as, of an app that has no backend to give roles. */
  viewedRole: string | null
  viewAs: (role: string | null) => void
}

const RuntimeContext = React.createContext<RuntimeContextValue | null>(null)

export function useAppRuntime() {
  const ctx = React.useContext(RuntimeContext)
  if (!ctx) throw new Error("useAppRuntime must be used inside <AppRuntimeProvider>")
  return ctx
}

/** The active app theme, or null outside a runtime. */
export function useAppTheme() {
  return React.useContext(RuntimeContext)?.theme ?? null
}

const EMPTY_SNAPSHOT: RuntimeSnapshot = { collections: {}, settings: {}, user: null, signedIn: false }

/** The role lib/roles.ts last kept on this "phone" (its store persists like any other of the app's). */
function heldRole(settings: Record<string, unknown>): string | null {
  const key = Object.keys(settings).find((k) => /^asyncStorage:[^:]+:roles$/.test(k))
  if (!key) return null
  try {
    const held: unknown = JSON.parse(String(settings[key])).state?.held
    return Array.isArray(held) && typeof held[0] === "string" ? held[0] : null
  } catch {
    return null
  }
}

/** Passes the pointer on to a frame while a drag that began in it is outside: it gets no events of its own there. Returns how to stop. */
function forwardPointer(win: Window, post: (win: Window, msg: HostMessage) => void) {
  const frame = [...document.querySelectorAll("iframe")].find((f) => f.contentWindow === win)
  if (!frame) return () => {}
  const pass = (e: PointerEvent) => {
    const r = frame.getBoundingClientRect()
    const scale = r.width / frame.offsetWidth
    post(win, { kind: "pointer", x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale, shift: e.shiftKey, alt: e.altKey, up: e.type === "pointerup" || !e.buttons })
  }
  window.addEventListener("pointermove", pass, true)
  window.addEventListener("pointerup", pass, true)
  return () => {
    window.removeEventListener("pointermove", pass, true)
    window.removeEventListener("pointerup", pass, true)
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "")
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Matches a REST path like "/collections/:name/:id" against "/collections/tasks/t1", the same convention backend/src/routes/app-runtime.routes.ts and the self-host export's server/index.ts use. */
function matchHttpPath(pattern: string, path: string): Record<string, string> | null {
  const pParts = pattern.split("/").filter(Boolean)
  const uParts = path.split("/").filter(Boolean)
  if (pParts.length !== uParts.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < pParts.length; i++) {
    if (pParts[i].startsWith(":")) params[pParts[i].slice(1)] = decodeURIComponent(uParts[i])
    else if (pParts[i] !== uParts[i]) return null
  }
  return params
}

/** Compiles changed files only; a file that doesn't compile becomes a module that throws a readable error. */
function useCompiled(files: ProjectFiles) {
  const cache = React.useRef(new Map<string, { src: string; key: string; out: string }>())
  return React.useMemo(() => {
    // Names the project's own files export, so a missing `import { TopBar }` is added.
    const local = projectExports(files)
    const key = Object.entries(local)
      .map(([n, e]) => `${n}@${e.module}`)
      .sort()
      .join(",")
    const out: Record<string, string> = {}
    for (const [path, src] of Object.entries(files)) {
      const hit = cache.current.get(path)
      if (hit && hit.src === src && hit.key === key) {
        out[path] = hit.out
        continue
      }
      let compiled: string
      try {
        compiled = compileForPreview(path, src, local)
      } catch (e) {
        const msg = `${path} doesn't compile: ${e instanceof Error ? e.message : String(e)}`
        compiled = `throw new Error(${JSON.stringify(msg)})`
      }
      cache.current.set(path, { src, key, out: compiled })
      out[path] = compiled
    }
    return out
  }, [files])
}

/** While added packages are still loading, the previous modules stay: a screen run without one would crash for a moment. */
function useHeldModules(next: Record<string, string>, settled: boolean) {
  const held = React.useRef(next)
  if (settled) held.current = next
  return held.current
}

export function AppRuntimeProvider({
  appId,
  theme,
  themes,
  dataModel,
  backendConfig,
  files,
  planned,
  active,
  onThemeChange,
  onRuntimeError,
  children,
}: {
  /** Every runtime error from any frame (canvas or preview), for self-repair. */
  onRuntimeError?: (message: string, file?: string) => void
  appId: string
  theme: AppTheme | null
  themes: AppTheme[]
  dataModel: DataModel | null
  backendConfig: BackendConfig
  /** Every project file, screens included. */
  files: ProjectFiles
  planned: PlannedRoute[]
  /** Whether canvas or preview is actually visible: the data is only loaded while it is. */
  active: boolean
  onThemeChange?: (id: string) => void
  children: React.ReactNode
}) {
  const backend: AppBackend = React.useMemo(() => createBackend(appId, backendConfig), [appId, backendConfig])
  const model = React.useMemo(() => dataModel ?? emptyDataModel(), [dataModel])
  const compiled = useCompiled(files)
  const { bundles, settled } = usePackageBundles(files)
  const modules = useHeldModules(React.useMemo(() => ({ ...compiled, ...bundles }), [compiled, bundles]), settled)
  const frames = React.useRef(new Map<Window, Entry>())
  const latest = React.useRef({ modules, planned, snapshot: EMPTY_SNAPSHOT, theme, themes })
  latest.current = { ...latest.current, modules, planned, theme, themes }
  const collections = React.useRef(new Set<string>())
  const stopForwarding = React.useRef(() => {})
  React.useEffect(() => () => stopForwarding.current(), [])
  const onThemeChangeRef = React.useRef(onThemeChange)
  onThemeChangeRef.current = onThemeChange
  const onRuntimeErrorRef = React.useRef(onRuntimeError)
  onRuntimeErrorRef.current = onRuntimeError

  const post = React.useCallback((win: Window, msg: HostMessage) => {
    try {
      // The frame's origin is opaque ("null"), so "*" is the only target that reaches it.
      win.postMessage({ ...msg, __app: BRIDGE_TAG }, "*")
    } catch {
      // A frame that went away.
    }
  }, [])

  const broadcast = React.useCallback(
    (msg: HostMessage) => {
      for (const win of frames.current.keys()) post(win, msg)
    },
    [post]
  )

  const sendTheme = React.useCallback(
    (win: Window) => {
      const { theme: t, themes: list } = latest.current
      if (t) post(win, { kind: "theme", theme: t, themes: list.length ? list : [t] })
    },
    [post]
  )

  const [viewedRole, setViewedRole] = React.useState<string | null>(null)
  const viewAs = React.useCallback(
    (role: string | null) => {
      for (const [win, { mode }] of frames.current) if (mode === "interactive") post(win, { kind: "view-as", role })
    },
    [post]
  )

  const load = React.useCallback(async () => {
    const names = new Set([...model.collections.map((c) => c.name), ...collections.current])
    // A remote backend loads everything in one request; the local one reads each part.
    const bulk = backend.snapshot ? await backend.snapshot([...names]) : null
    const [lists, settings, user] = bulk
      ? [Object.entries(bulk.collections), bulk.settings, bulk.user]
      : await Promise.all([
          Promise.all([...names].map(async (n) => [n, await backend.db.list(n)] as const)),
          backend.kv.all(),
          backend.auth.current(),
        ])
    const next: RuntimeSnapshot = { collections: Object.fromEntries(lists), settings, user: user ?? model.user, signedIn: !!user }
    latest.current.snapshot = next
    setViewedRole(heldRole(settings))
    broadcast({ kind: "data", data: next })
  }, [backend, model, broadcast])

  // Reloads overlap when writes land back to back; share the one in flight. A
  // change reported while it runs may be missed by it, so that case reloads once more.
  const loading = React.useRef<Promise<void> | null>(null)
  const reloadAgain = React.useRef(false)
  const refresh = React.useCallback(
    (afterChange = true) => {
      if (loading.current) {
        if (afterChange) reloadAgain.current = true
        return loading.current
      }
      const p = (async () => {
        do {
          reloadAgain.current = false
          await load()
        } while (reloadAgain.current)
      })().finally(() => {
        loading.current = null
      })
      loading.current = p
      return p
    },
    [load]
  )

  React.useEffect(() => () => (backend as { dispose?: () => void }).dispose?.(), [backend])

  // Seed (or reseed after a plan change) and load the data. Nobody's looking
  // at canvas/preview while this is inactive, so skip loading.
  React.useEffect(() => {
    if (!active) return
    let alive = true
    void backend
      .init(model)
      .then(() => {
        if (alive) return refresh(false)
      })
      .catch((e) => console.error("app backend failed to start", e))
    const off = backend.subscribe(() => void refresh().catch(() => {}))
    return () => {
      alive = false
      off()
    }
  }, [backend, model, refresh, active])

  // New code reaches every frame; each re-renders in place.
  React.useEffect(() => {
    broadcast({ kind: "modules", modules, planned })
  }, [modules, planned, broadcast])

  // A theme switch only swaps the tokens screens read: no rebuild, no reload.
  React.useEffect(() => {
    for (const win of frames.current.keys()) sendTheme(win)
  }, [theme, themes, sendTheme])

  const persistMedia = React.useCallback(
    async (values: Record<string, unknown>) => {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(values)) {
        out[k] = typeof v === "string" && v.startsWith("data:") ? (await backend.storage.upload({ dataUrl: v })).url : v
      }
      return out
    },
    [backend]
  )

  const handleRpc = React.useCallback(
    async (entry: Entry, method: string, args: Record<string, unknown>): Promise<unknown> => {
      const collection = str(args.collection)
      if (collection) collections.current.add(collection)
      switch (method) {
        case "db.insert":
          return backend.db.insert(collection, await persistMedia(obj(args.values)))
        case "db.update":
          return backend.db.update(collection, str(args.id), await persistMedia(obj(args.patch)))
        case "db.remove":
          return backend.db.remove(collection, str(args.id))
        case "kv.set":
          return backend.kv.set(str(args.key), args.value)
        case "storage.upload":
          return backend.storage.upload({ dataUrl: str(args.dataUrl), name: str(args.name) || undefined })
        case "auth.signin":
          return backend.auth.signIn({ email: str(args.email), password: str(args.password) })
        case "auth.signup":
          return backend.auth.signUp({ name: str(args.name), email: str(args.email), password: str(args.password) })
        case "auth.reset":
          return backend.auth.resetPassword({ email: str(args.email) })
        case "auth.signOut":
          return backend.auth.signOut()
        case "auth.delete":
          return backend.auth.deleteAccount()
        case "theme.set":
          onThemeChangeRef.current?.(str(args.id))
          return null
        // A connected app's lib/api.ts (backend/src/services/app-project/api-client.ts)
        // calls real REST paths through Axios; the shim (shims/api.ts) turns each
        // call into this one RPC instead, answered from the same backend every
        // other op above already uses -- so the preview behaves like the real,
        // deployed server without actually running one.
        case "http": {
          const httpMethod = str(args.method).toUpperCase() || "GET"
          const url = str(args.url)
          const data = args.data
          let p: Record<string, string> | null
          if (httpMethod === "GET" && (p = matchHttpPath("/collections/:name", url))) {
            collections.current.add(p.name)
            return backend.db.list(p.name)
          }
          if (httpMethod === "POST" && (p = matchHttpPath("/collections/:name/query", url))) {
            collections.current.add(p.name)
            // The request is the app's; it can't choose the op or the collection.
            const { op: _op, collection: _collection, ...request } = obj(data)
            return backend.db.query(p.name, request)
          }
          if (httpMethod === "POST" && (p = matchHttpPath("/collections/:name", url))) {
            collections.current.add(p.name)
            return backend.db.insert(p.name, await persistMedia(obj(data)))
          }
          if (httpMethod === "GET" && (p = matchHttpPath("/collections/:name/:id", url))) {
            collections.current.add(p.name)
            return backend.db.get(p.name, p.id)
          }
          if (httpMethod === "PATCH" && (p = matchHttpPath("/collections/:name/:id", url))) {
            collections.current.add(p.name)
            return backend.db.update(p.name, p.id, await persistMedia(obj(data)))
          }
          if (httpMethod === "DELETE" && (p = matchHttpPath("/collections/:name/:id", url))) {
            collections.current.add(p.name)
            await backend.db.remove(p.name, p.id)
            return null
          }
          if (httpMethod === "GET" && url === "/settings") return backend.kv.all()
          if (httpMethod === "PUT" && (p = matchHttpPath("/settings/:key", url))) {
            await backend.kv.set(p.key, obj(data).value)
            return null
          }
          if (httpMethod === "POST" && url === "/auth/sign-up") return { token: "preview", user: await backend.auth.signUp({ name: str(obj(data).name), email: str(obj(data).email), password: str(obj(data).password) }) }
          if (httpMethod === "POST" && url === "/auth/sign-in") return { token: "preview", user: await backend.auth.signIn({ email: str(obj(data).email), password: str(obj(data).password) }) }
          if (httpMethod === "POST" && url === "/auth/sign-out") {
            await backend.auth.signOut()
            return null
          }
          if (httpMethod === "POST" && url === "/auth/reset-password") {
            await backend.auth.resetPassword({ email: str(obj(data).email) })
            return null
          }
          if (httpMethod === "DELETE" && url === "/auth/me") {
            await backend.auth.deleteAccount()
            return null
          }
          if (httpMethod === "GET" && url === "/auth/me") {
            const user = await backend.auth.current()
            // Canvas screens are for designing, so they show the app's sample user rather than the
            // sign-in page every protected screen redirects a signed-out visitor to. The phone preview
            // (interactive) still behaves like the real app.
            return user ?? (entry.mode === "static" ? { id: "sample-user", ...model.user } : null)
          }
          if (httpMethod === "POST" && url === "/uploads") return backend.storage.upload({ dataUrl: str(obj(data).dataUrl), name: str(obj(data).name) || undefined })
          throw new BackendError(`That request isn't supported yet (${httpMethod} ${url}).`)
        }
        default:
          if (method.startsWith("ui.") || method === "native") {
            return entry.handlers.current?.onNative ? entry.handlers.current.onNative(method, args) : null
          }
          throw new BackendError("That action isn't supported yet.")
      }
    },
    [backend, model, persistMedia]
  )

  React.useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const win = e.source as Window | null
      if (!win) return
      const entry = frames.current.get(win)
      const msg = e.data as (FrameMessage & { __app?: string }) | null
      if (!entry || !msg || msg.__app !== BRIDGE_TAG) return
      switch (msg.kind) {
        case "ready": {
          const l = latest.current
          sendTheme(win)
          // Nothing until the data has loaded: the frame's stored values (a signed-in session among them) wait for the first snapshot.
          if (l.snapshot !== EMPTY_SNAPSHOT) post(win, { kind: "data", data: l.snapshot })
          post(win, { kind: "modules", modules: l.modules, planned: l.planned })
          break
        }
        case "rpc":
          handleRpc(entry, String(msg.method), obj(msg.args)).then(
            (result) => post(win, { kind: "rpc-result", id: msg.id, result: result ?? null }),
            (err) =>
              post(win, {
                kind: "rpc-result",
                id: msg.id,
                error: err instanceof BackendError ? err.message : "Something went wrong. Please try again.",
              })
          )
          break
        case "route":
          entry.handlers.current?.onRoute?.(msg.pathname)
          break
        case "error":
          entry.handlers.current?.onError?.(msg.message, msg.file)
          onRuntimeErrorRef.current?.(msg.message, msg.file)
          break
        case "select":
          entry.handlers.current?.onSelectElement?.(msg.element)
          break
        case "select-many":
          entry.handlers.current?.onSelectMany?.({ count: msg.count, rect: msg.rect })
          break
        case "drag-start":
          stopForwarding.current()
          stopForwarding.current = forwardPointer(win, post)
          entry.handlers.current?.onElementDrag?.(true)
          break
        case "drag-end":
          stopForwarding.current()
          entry.handlers.current?.onElementDrag?.(false)
          break
        case "shift":
          entry.handlers.current?.onShift?.(msg.held)
          break
        case "edit":
          entry.handlers.current?.onElementEdits?.(msg.edits, msg.step)
          break
        case "undo":
          entry.handlers.current?.onUndo?.()
          break
        case "redo":
          entry.handlers.current?.onRedo?.()
          break
        case "deselect":
          entry.handlers.current?.onDeselectElement?.()
          break
        case "element-rect":
          entry.handlers.current?.onElementRect?.(msg.eid, msg.rect)
          break
      }
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [handleRpc, post, sendTheme])

  const register = React.useCallback((win: Window, handlers: React.RefObject<FrameHandlers>, mode: PreviewMode) => {
    frames.current.set(win, { handlers, mode })
    return () => {
      if (frames.current.get(win)?.handlers === handlers) frames.current.delete(win)
    }
  }, [])

  const resetData = React.useCallback(() => {
    forgetPermissions(appId)
    return backend.reset()
  }, [backend, appId])

  const value = React.useMemo<RuntimeContextValue>(() => ({ appId, theme, register, post, latest, resetData, viewedRole, viewAs }), [appId, theme, register, post, resetData, viewedRole, viewAs])
  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>
}

// Frames load the runtime from our origin; everything else stays blocked.
function frameDocument(config: FrameConfig) {
  const origin = window.location.origin
  const csp = [
    "default-src 'none'",
    `script-src ${origin} 'unsafe-inline' 'unsafe-eval'`,
    "style-src 'unsafe-inline'",
    `font-src ${origin} data:`,
    // Our origin serves files apps store with their backend provider (/api/app-files).
    // https: covers remote photos the app references (ImageKit-hosted or
    // user-picked URLs); the frame is sandboxed with no same-origin access,
    // so it carries no cookies/credentials for those requests to leak.
    `img-src data: blob: https: ${origin}`,
    // Hooks of the app call the public HTTPS API the user named (the policy gate allows fetch only there). Same
    // reasoning as img-src: the frame is sandboxed, so these requests carry no cookies or credentials.
    // data: and blob: never leave the browser: an app reads a picked photo through them to upload it.
    // wss: is how a connected app hears about other people's changes.
    "connect-src https: wss: data: blob:",
    "media-src data: blob:",
    // MapLibre reads its map tiles in a worker it starts from a blob.
    "worker-src blob:",
  ].join("; ")
  const cfg = JSON.stringify(config).replace(/</g, "\\u003c")
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:Ionicons;src:url(${origin}/preview/Ionicons.ttf) format("truetype");font-display:block}${previewFontCss(`${origin}/preview/fonts`)}${previewSystemFontCss(`${origin}/preview/fonts`)}</style></head><body><div id="root"></div><script>window.__PREVIEW_CFG__=${cfg}</script><script src="${origin}/preview/runtime.js"></script></body></html>`
}

/**
 * One app frame. Sandboxed with scripts but without same-origin access: the
 * generated code can't touch the workspace, its cookies or its storage.
 */
export function RuntimeFrame({
  route,
  mode,
  platform = "ios",
  device,
  appName,
  handlers,
  inspect = false,
  inspectScale = 1,
  inspectFree = true,
  frameRef,
  resetKey,
  tappedNotification,
  permissionsKey,
  className,
  style,
}: {
  /** Pathname the app opens on, e.g. "/home". */
  route: string
  mode: PreviewMode
  platform?: "ios" | "android"
  /** The phone the app sees (window, insets, font scale); the platform's default phone when omitted. Fixed for the frame's life: remount to change it. */
  device?: DeviceMetrics
  appName: string
  handlers?: FrameHandlers
  /** Hover/select elements (for the inline editor). */
  inspect?: boolean
  /** How big the frame is shown on screen, for what the inline editor draws in it. */
  inspectScale?: number
  /** Whether dragging an element there places it anywhere, or moves it within the layout. */
  inspectFree?: boolean
  /** For talking to the app in this frame directly. */
  frameRef?: React.Ref<FrameHandle>
  /** Changing it sends the app back to `route` without reloading. */
  resetKey?: unknown
  /** A new object each time the person taps a notification banner. */
  tappedNotification?: { id: string } | null
  /** Changing it tells the app its permissions changed outside it. */
  permissionsKey?: number
  className?: string
  style?: React.CSSProperties
}) {
  const { register, post } = useAppRuntime()
  const ref = React.useRef<HTMLIFrameElement>(null)
  const handlersRef = React.useRef<FrameHandlers>(handlers ?? {})
  handlersRef.current = handlers ?? {}

  // Built once in the browser (it needs our origin); code, theme and data then arrive as messages.
  const [doc, setDoc] = React.useState<string | null>(null)
  const initial = React.useRef<FrameConfig>({ mode, route, platform, appName, device: device ?? deviceMetrics(defaultDevice(platform)) })
  React.useEffect(() => setDoc(frameDocument(initial.current)), [])

  React.useEffect(() => {
    const win = ref.current?.contentWindow
    if (!win) return
    return register(win, handlersRef, initial.current.mode)
  }, [register, doc])

  const first = React.useRef(true)
  React.useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const win = ref.current?.contentWindow
    if (win) post(win, { kind: "reset", route })
  }, [route, resetKey, post])

  React.useEffect(() => {
    const win = ref.current?.contentWindow
    if (win) post(win, { kind: "inspect", enabled: inspect, scale: inspectScale, free: inspectFree })
  }, [inspect, inspectScale, inspectFree, post])

  React.useImperativeHandle(frameRef, () => ({
    send: (msg) => {
      const win = ref.current?.contentWindow
      if (win) post(win, msg)
    },
  }), [post])

  React.useEffect(() => {
    const win = ref.current?.contentWindow
    if (win && tappedNotification) post(win, { kind: "open-notification", id: tappedNotification.id })
  }, [tappedNotification, post])

  React.useEffect(() => {
    const win = ref.current?.contentWindow
    if (win && permissionsKey) post(win, { kind: "permissions-changed" })
  }, [permissionsKey, post])

  return (
    <iframe
      ref={ref}
      title="App preview"
      srcDoc={doc ?? undefined}
      sandbox="allow-scripts allow-forms"
      className={className}
      style={style}
      onLoad={() => {
        const win = ref.current?.contentWindow
        if (win && inspect) post(win, { kind: "inspect", enabled: true, scale: inspectScale, free: inspectFree })
      }}
    />
  )
}
