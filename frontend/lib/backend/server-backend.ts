"use client"

// A connected backend: the app's data, settings, files and users live in the
// creator's project on a backend provider. Whichever provider it is, every
// call goes to this app's server (/api/projects/[id]/backend/data), which
// holds the project's credentials and talks to the provider; nothing secret
// ever reaches the browser, and nothing here is provider-specific.
//
// No live sync: data is fetched on load and again after this client's own writes
// (subscribe() listeners are told). A change made from another device or tab shows
// up on the next load.

import { providerInfo, type BackendProviderId } from "@app/shared/app-backend/providers"
import type { DataModel } from "@app/shared/app-runtime/data-model"
import { apiClient, getApiErrorData, isApiNetworkError } from "@/lib/api-client"
import { compressImage } from "./local-backend"
import type { QueryRequest } from "@app/shared/app-runtime/query"
import { BackendError, type AppBackend, type AppRecord, type AppUser, type BackendChange, type QueryPage } from "./types"

export class ServerBackend implements AppBackend {
  private listeners = new Set<(c: BackendChange) => void>()
  private sessionKey: string

  constructor(
    readonly appId: string,
    readonly provider: BackendProviderId
  ) {
    // Per provider: a session token from one provider's auth means nothing to another's.
    this.sessionKey = `anything:${provider}-session:${appId}`
  }

  private get session() {
    try {
      return window.localStorage.getItem(this.sessionKey) ?? ""
    } catch {
      return ""
    }
  }

  private set session(token: string) {
    try {
      if (token) window.localStorage.setItem(this.sessionKey, token)
      else window.localStorage.removeItem(this.sessionKey)
    } catch {}
  }

  private async call<T>(op: string, body: Record<string, unknown> = {}): Promise<T> {
    try {
      const res = await apiClient.post<{ result?: T; error?: string }>(
        `/api/projects/${encodeURIComponent(this.appId)}/backend/data`,
        { op, ...body },
        {
          headers: { "x-app-session": this.session },
        }
      )
      return res.data.result as T
    } catch (err) {
      const data = getApiErrorData<{ error?: string }>(err)
      if (data?.error) throw new BackendError(data.error)
      if (isApiNetworkError(err)) {
        throw new BackendError("You're offline. Check your connection and try again.")
      }
      throw new BackendError("Something went wrong. Please try again.")
    }
  }

  private emit(change: BackendChange) {
    for (const l of this.listeners) l(change)
  }

  // The server only acts on init when the data model changed, so asking again for
  // the same model (effect re-runs, a pane toggling active) would be a wasted request.
  private initialized: { hash: string; done: Promise<void> } | null = null

  init(model: DataModel) {
    if (this.initialized?.hash !== model.hash) {
      const done = this.call("init").then(() => {})
      const entry = { hash: model.hash, done }
      this.initialized = entry
      done.catch(() => {
        if (this.initialized === entry) this.initialized = null
      })
    }
    return this.initialized!.done
  }

  /** Everything the preview shows, in one request. */
  async snapshot(collections: string[]) {
    const r = await this.call<{
      collections: Record<string, AppRecord[]>
      settings: Record<string, unknown>
      user: AppUser | null
    }>("snapshot", { collections })
    return r
  }

  // Every preview frame has its own React Query cache, so N frames on a screen
  // that lists a collection ask for it N times at once; they can share one request.
  // A write drops the entry so a list started after it is never answered by one started before.
  private lists = new Map<string, Promise<AppRecord[]>>()

  private list(collection: string) {
    let p = this.lists.get(collection)
    if (!p) {
      p = this.call<AppRecord[]>("list", { collection })
      this.lists.set(collection, p)
      const forget = () => {
        if (this.lists.get(collection) === p) this.lists.delete(collection)
      }
      p.then(forget, forget)
    }
    return p
  }

  db = {
    list: (collection: string) => this.list(collection),
    get: (collection: string, id: string) => this.call<AppRecord | null>("get", { collection, id }),
    query: (collection: string, request: QueryRequest) => this.call<QueryPage>("query", { ...request, collection }),
    insert: async (collection: string, values: Record<string, unknown>) => {
      this.lists.delete(collection)
      const r = await this.call<AppRecord>("insert", { collection, values })
      this.lists.delete(collection)
      this.emit({ type: "db", collection })
      return r
    },
    update: async (collection: string, id: string, patch: Record<string, unknown>) => {
      this.lists.delete(collection)
      const r = await this.call<AppRecord>("update", { collection, id, patch })
      this.lists.delete(collection)
      this.emit({ type: "db", collection })
      return r
    },
    remove: async (collection: string, id: string) => {
      this.lists.delete(collection)
      await this.call("remove", { collection, id })
      this.lists.delete(collection)
      this.emit({ type: "db", collection })
    },
  }

  kv = {
    all: () => this.call<Record<string, unknown>>("settings"),
    set: async (key: string, value: unknown) => {
      await this.call("setSetting", { key, value })
      this.emit({ type: "kv" })
    },
  }

  storage = {
    upload: async ({ dataUrl, name }: { dataUrl: string; name?: string }) =>
      this.call<{ url: string }>("upload", { dataUrl: await compressImage(dataUrl, 1600), name }),
  }

  auth = {
    current: () => this.call<AppUser | null>("auth.current"),
    signUp: async (input: { name?: string; email: string; password: string }) => {
      const r = await this.call<{ token: string; user: AppUser }>("auth.signUp", input)
      this.session = r.token
      this.emit({ type: "auth" })
      return r.user
    },
    signIn: async (input: { email: string; password: string }) => {
      const r = await this.call<{ token: string; user: AppUser }>("auth.signIn", input)
      this.session = r.token
      this.emit({ type: "auth" })
      return r.user
    },
    signOut: async () => {
      await this.call("auth.signOut").catch(() => {})
      this.session = ""
      this.emit({ type: "auth" })
    },
    deleteAccount: async () => {
      await this.call("auth.deleteAccount")
      this.session = ""
      this.emit({ type: "auth" })
    },
    resetPassword: async ({ email }: { email: string }) => {
      await this.call("auth.resetPassword", { email })
    },
  }

  subscribe(listener: (c: BackendChange) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async reset() {
    // Real data in the creator's database is never wiped from the preview.
    const { label } = providerInfo(this.provider)
    throw new BackendError(`This app's data lives in ${label}. Manage or clear it in your ${label} dashboard.`)
  }

  dispose() {
    this.listeners.clear()
  }
}
