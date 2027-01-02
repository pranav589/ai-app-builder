// The frame's side of the host connection, plus the small stores the
// shims read from (theme, data, compiled modules).

import { BRIDGE_TAG, EVERY_ROLE_FLAG, type Align, type FrameConfig, type FrameMessage, type HostMessage, type Pin, type PlannedRoute, type RuntimeSnapshot } from "@app/shared/preview/protocol"
import { defaultDevice, deviceMetrics } from "@app/shared/preview/devices"
import type { AppTheme } from "@app/shared/app-runtime/theme"

declare global {
  interface Window {
    __PREVIEW_CFG__?: FrameConfig
  }
}

const given: Partial<FrameConfig> = window.__PREVIEW_CFG__ ?? {}
// The backend's render gate builds its own config, without a device: it gets the platform's usual phone.
export const config: FrameConfig = { mode: "interactive", route: "/", platform: "ios", appName: "App", ...given, device: given.device ?? deviceMetrics(defaultDevice(given.platform ?? "ios")) }

// Before any app code runs: lib/roles.ts reads it as it loads.
if (config.everyRole || config.mode === "static") (globalThis as Record<string, unknown>)[EVERY_ROLE_FLAG] = true

// The shims keep values worked out from the device (bar heights, the keyboard's size, Platform.OS); each recomputes
// them here when a "device" message switches the phone.
const deviceListeners: (() => void)[] = []
/** Runs `fn` now and again whenever the phone being drawn changes. */
export function onDevice(fn: () => void) {
  fn()
  deviceListeners.push(fn)
}

export function post(msg: FrameMessage) {
  try {
    window.parent.postMessage({ ...msg, __app: BRIDGE_TAG }, "*")
  } catch {
    // Detached frame.
  }
}

let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

export function rpc<T = unknown>(method: string, args: Record<string, unknown> = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    post({ kind: "rpc", id, method, args })
  })
}

/** A tiny external store usable with React's useSyncExternalStore. */
export function createStore<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next: T) {
      value = next
      for (const l of listeners) l()
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
  }
}

const FALLBACK_THEME: AppTheme = {
  id: "default",
  name: "Default",
  mode: "light",
  radius: "soft",
  colors: {
    primary: "#2f5bea",
    onPrimary: "#ffffff",
    primarySoft: "#e8eefd",
    accent: "#f59e0b",
    onAccent: "#111111",
    background: "#f6f7f9",
    surface: "#ffffff",
    surfaceAlt: "#f0f1f4",
    text: "#111318",
    textMuted: "#5f6470",
    border: "#e4e6ea",
    success: "#16a34a",
    warning: "#d97706",
    danger: "#dc2626",
  },
}

export const themeStore = createStore<{ theme: AppTheme; themes: AppTheme[] }>({ theme: FALLBACK_THEME, themes: [FALLBACK_THEME] })
export const dataStore = createStore<RuntimeSnapshot>({ collections: {}, settings: {}, user: null, signedIn: false })
let arrived: () => void
/** Resolves with the first snapshot from the host: before it, what the app stored earlier isn't known yet. */
export const dataArrived = new Promise<void>((resolve) => (arrived = resolve))

export const moduleStore = createStore<{ modules: Record<string, string>; planned: PlannedRoute[]; version: number }>({
  modules: {},
  planned: [],
  version: 0,
})

type Handlers = {
  reset?: (route: string) => void
  inspect?: (enabled: boolean, scale: number, free: boolean) => void
  unplace?: () => void
  align?: (how: Align) => void
  pin?: (axis: "x" | "y", to: Pin) => void
  deselect?: () => void
  selectParent?: () => void
  key?: (key: { key: string; shift: boolean; mod: boolean }) => void
  pointer?: (x: number, y: number, keys: { shift: boolean; alt: boolean }, up: boolean) => void
  undo?: (step: string) => void
  redo?: (step: string) => void
  openNotification?: (id: string) => void
  permissionsChanged?: () => void
  viewAs?: (role: string | null) => void
  applyEdit?: (edit: Extract<HostMessage, { kind: "apply-edit" }>["edit"], step: string) => void
}
export const handlers: Handlers = {}

window.addEventListener("message", (e) => {
  if (e.source !== window.parent) return
  const m = e.data as (HostMessage & { __app?: string }) | null
  if (!m || m.__app !== BRIDGE_TAG) return
  switch (m.kind) {
    case "rpc-result": {
      const p = pending.get(m.id)
      if (!p) return
      pending.delete(m.id)
      if (m.error) p.reject(new Error(m.error))
      else p.resolve(m.result)
      break
    }
    case "theme":
      themeStore.set({ theme: m.theme, themes: m.themes })
      break
    case "data":
      dataStore.set(m.data)
      arrived()
      break
    case "modules":
      moduleStore.set({ modules: m.modules, planned: m.planned, version: moduleStore.get().version + 1 })
      break
    case "reset":
      handlers.reset?.(m.route)
      break
    case "inspect":
      handlers.inspect?.(m.enabled, m.scale, m.free)
      break
    case "apply-edit":
      handlers.applyEdit?.(m.edit, m.step)
      break
    case "deselect":
      handlers.deselect?.()
      break
    case "key":
      handlers.key?.(m)
      break
    case "pointer":
      handlers.pointer?.(m.x, m.y, { shift: m.shift, alt: m.alt }, m.up)
      break
    case "undo":
      handlers.undo?.(m.step)
      break
    case "redo":
      handlers.redo?.(m.step)
      break
    case "unplace":
      handlers.unplace?.()
      break
    case "align":
      handlers.align?.(m.how)
      break
    case "pin":
      handlers.pin?.(m.axis, m.to)
      break
    case "select-parent":
      handlers.selectParent?.()
      break
    case "open-notification":
      handlers.openNotification?.(m.id)
      break
    case "view-as":
      handlers.viewAs?.(m.role)
      break
    case "permissions-changed":
      handlers.permissionsChanged?.()
      break
    case "device":
      config.platform = m.platform
      config.device = m.device
      for (const fn of deviceListeners) fn()
      // App code reads Platform and the window size as its modules load (Platform.select at the top of a file), so they load again.
      moduleStore.set({ ...moduleStore.get(), version: moduleStore.get().version + 1 })
      break
  }
})
