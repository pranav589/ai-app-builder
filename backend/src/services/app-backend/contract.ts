// What a generated app's backend must provide, whichever provider runs it:
// records, settings, files and the app's own end-user accounts. app-ops.ts
// serves the app's { op, ...args } calls from these, so a provider adapter
// implements AppServices and nothing in the op protocol (or the apps) changes.
// Copied into self-host exports with app-ops.ts, so it imports only types.

import type { NormalizedQuery } from "@app/shared/app-runtime/query"

/** `message` is safe to show to the app's user; `status` is the HTTP answer. */
export class AppBackendError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message)
  }
}

/** A provisioned backend's credentials (stored encrypted); each provider defines its own keys. */
export type AppEnv = Record<string, string>

export type AppRecord = Record<string, unknown>

export type AppUser = { id: string; name: string; email: string; avatar?: string }

/**
 * What the op dispatcher knows about the caller, never the app: `ownerId` limits a read, update or delete
 * to that end user's records; `viewerId` is the signed-in user, for derived fields that ask "did the
 * caller do this" (a record's `liked`); `within` limits it to records whose `field` is one of `ids` (the
 * groups the caller is a member of, for members-only rules) or, with `creator`, that this user created.
 */
export type Scope = { ownerId?: string; viewerId?: string; within?: { field: string; ids: string[]; creator?: string } }

/** Whether a scope narrows which records a call may touch, so a miss means "not yours" rather than "already gone". */
export const narrows = (scope?: Scope) => !!(scope?.ownerId || scope?.within)

/** Whether a record is inside a `within` scope: in one of the caller's groups, or (when that counts) created by them. */
export const inGroup = (r: AppRecord, within: NonNullable<Scope["within"]>) =>
  within.ids.includes(String(r[within.field])) || (!!within.creator && r.ownerId === within.creator)

export type QueryPage = { items: AppRecord[]; nextCursor?: string }

/**
 * Every record also carries `ownerId` (the end user who created it, null for seed rows and for collections
 * that don't track owners), plus the collection's derived fields on reads. Writes answer the record without them.
 */
export interface AppDataApi {
  list(collection: string, scope?: Scope): Promise<AppRecord[]>
  get(collection: string, id: string, scope?: Scope): Promise<AppRecord | null>
  /** A filtered, sorted, paged read. `query` is already validated against the data model (shared/app-runtime/query.ts). */
  query(collection: string, query: NormalizedQuery, scope?: Scope): Promise<QueryPage>
  /** `ownerId` is stamped on the record; a client-sent `ownerId` in `values` is ignored. */
  insert(collection: string, values: AppRecord, ownerId?: string): Promise<AppRecord>
  /** Throws a 404 AppBackendError when the record is gone, or (with `scope.ownerId`) isn't that user's. */
  update(collection: string, id: string, patch: AppRecord, scope?: Scope): Promise<AppRecord>
  /** With `scope.ownerId`, throws a 404 AppBackendError when no record of that user's matches; without it, removing a missing record is not an error. */
  remove(collection: string, id: string, scope?: Scope): Promise<void>
  /** Deletes every record an end user owns, across all collections: part of deleting their account. */
  removeOwnedBy(ownerId: string): Promise<void>
  settings(): Promise<Record<string, unknown>>
  setSetting(key: string, value: unknown): Promise<void>
  /** Bumped on every write; apps poll it to sync live. */
  version(): Promise<number>
}

export interface AppAuthApi {
  signUp(input: { name?: string; email: string; password: string }): Promise<{ token: string; user: AppUser }>
  signIn(input: { email: string; password: string }): Promise<{ token: string; user: AppUser }>
  /** null when signed out or the session expired. */
  current(token: string): Promise<AppUser | null>
  signOut(token: string): Promise<void>
  resetPassword(email: string): Promise<void>
  /** Removes the signed-in end user's sign-in identity for good (their records go first: AppDataApi.removeOwnedBy). */
  deleteAccount(token: string): Promise<void>
}

export interface AppServices {
  data: AppDataApi
  auth: AppAuthApi
  /** Stores a picked file (a data: URL) and answers the URL it's served from. */
  upload(dataUrl: string): Promise<{ url: string }>
}
