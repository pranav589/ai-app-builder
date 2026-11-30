import { and, eq, sql } from "drizzle-orm"

import { db, providerConnections } from "@/db"
import { decryptSecret, encryptSecret } from "@/lib/crypto/secret-box"
import type { BackendProviderId } from "@app/shared/app-backend/providers"

// Where every provider keeps the creator's account link (their access token for
// that provider), so a provider adapter never needs a table of its own.

export type Connection = {
  accessToken: string
  refreshToken: string | null
  expiresAt: Date | null
  /** Provider-specific, non-secret values stored with the link. */
  meta: Record<string, string>
}

export async function saveConnection(
  userId: string,
  provider: BackendProviderId,
  c: { accessToken: string; refreshToken?: string | null; expiresAt?: Date | null; meta?: Record<string, string> }
) {
  const now = new Date()
  const values = {
    accessTokenEnc: encryptSecret(c.accessToken),
    refreshTokenEnc: c.refreshToken ? encryptSecret(c.refreshToken) : null,
    expiresAt: c.expiresAt ?? null,
    meta: c.meta ?? {},
    status: "active",
    updatedAt: now,
  }
  await db
    .insert(providerConnections)
    .values({ userId, provider, ...values, connectedAt: now })
    .onConflictDoUpdate({ target: [providerConnections.userId, providerConnections.provider], set: { ...values, connectedAt: now } })
}

const keyOf = (userId: string, provider: BackendProviderId) => and(eq(providerConnections.userId, userId), eq(providerConnections.provider, provider))

/** The user's working link to the provider, or null when they haven't connected (or disconnected). */
export async function getConnection(userId: string, provider: BackendProviderId): Promise<Connection | null> {
  const [row] = await db.select().from(providerConnections).where(keyOf(userId, provider)).limit(1)
  if (!row || row.status !== "active") return null
  try {
    return {
      accessToken: decryptSecret(row.accessTokenEnc),
      refreshToken: row.refreshTokenEnc ? decryptSecret(row.refreshTokenEnc) : null,
      expiresAt: row.expiresAt,
      meta: row.meta,
    }
  } catch {
    // Encrypted with a key we no longer have: connect again.
    return null
  }
}

export async function hasConnection(userId: string, provider: BackendProviderId) {
  const [row] = await db.select({ status: providerConnections.status }).from(providerConnections).where(keyOf(userId, provider)).limit(1)
  return row?.status === "active"
}

/** The provider rejected the token: the person disconnected the app on their side. */
export async function markRevoked(userId: string, provider: BackendProviderId) {
  await db.update(providerConnections).set({ status: "revoked", updatedAt: sql`now()` }).where(keyOf(userId, provider))
}

export async function forgetConnection(userId: string, provider: BackendProviderId) {
  await db.delete(providerConnections).where(keyOf(userId, provider))
}
