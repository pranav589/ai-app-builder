import { randomUUID } from "node:crypto"
import { and, desc, eq } from "drizzle-orm"
import { db, storeCredentials, type StoreCredentialKind, type StoreCredentialRow } from "@/db"
import type { StoreCredentialInput, StoreCredentialView } from "@app/shared/api-types"
import { decryptSecret, encryptSecret } from "../crypto/secret-box"
import { checkAppleKey, parseAppleKey, type AppleKey } from "./apple-key"
import { StoreCredentialError } from "./errors"
import { checkServiceAccount, parseServiceAccount } from "./google-key"

const LABEL_MAX = 60

/** What a submission needs from a saved key, decrypted. */
export type StoreSecret = { kind: "apple_asc_key"; key: AppleKey } | { kind: "google_play_sa"; json: string }

const view = (row: StoreCredentialRow): StoreCredentialView => ({
  id: row.id,
  kind: row.kind,
  label: row.label,
  publicId: row.publicId,
  createdAt: row.createdAt.toISOString(),
  lastValidatedAt: row.lastValidatedAt?.toISOString() ?? null,
})

export async function listStoreCredentials(userId: string): Promise<StoreCredentialView[]> {
  const rows = await db.select().from(storeCredentials).where(eq(storeCredentials.userId, userId)).orderBy(desc(storeCredentials.createdAt))
  return rows.map(view)
}

/** Checks the key with Apple or Google, then stores it encrypted. Nothing is saved when the check fails. */
export async function saveStoreCredential(userId: string, input: StoreCredentialInput): Promise<StoreCredentialView> {
  const label = typeof input?.label === "string" ? input.label.trim().slice(0, LABEL_MAX) : ""
  let kind: StoreCredentialKind
  let secret: string
  let publicId: string
  if (input?.kind === "apple_asc_key") {
    const key = parseAppleKey(input)
    await checkAppleKey(key)
    kind = input.kind
    secret = JSON.stringify(key)
    publicId = key.keyId
  } else if (input?.kind === "google_play_sa") {
    const sa = parseServiceAccount(input.json)
    await checkServiceAccount(sa)
    kind = input.kind
    secret = sa.json
    publicId = sa.clientEmail
  } else {
    throw new StoreCredentialError("Choose an App Store Connect key or a Google Play service account.")
  }
  const [row] = await db
    .insert(storeCredentials)
    .values({
      id: randomUUID(),
      userId,
      kind,
      label: label || (kind === "apple_asc_key" ? "App Store Connect key" : "Google Play service account"),
      secretEnc: encryptSecret(secret),
      publicId,
      lastValidatedAt: new Date(),
    })
    .returning()
  return view(row)
}

export async function deleteStoreCredential(userId: string, id: string): Promise<void> {
  const deleted = await db
    .delete(storeCredentials)
    .where(and(eq(storeCredentials.id, id), eq(storeCredentials.userId, userId)))
    .returning({ id: storeCredentials.id })
  if (!deleted.length) throw new StoreCredentialError("Key not found.", 404)
}

/** A key the user owns, decrypted for a submission. */
export async function getStoreSecret(userId: string, id: string): Promise<StoreSecret> {
  const [row] = await db
    .select()
    .from(storeCredentials)
    .where(and(eq(storeCredentials.id, id), eq(storeCredentials.userId, userId)))
    .limit(1)
  if (!row) throw new StoreCredentialError("Key not found.", 404)
  const plain = decryptSecret(row.secretEnc)
  return row.kind === "apple_asc_key" ? { kind: row.kind, key: JSON.parse(plain) as AppleKey } : { kind: row.kind, json: plain }
}
