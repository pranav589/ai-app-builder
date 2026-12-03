import { createHash, randomBytes } from "node:crypto"
import { and, eq, gt, lt } from "drizzle-orm"
import { db, userSessions } from "@/db"
import { SESSION_MAX_AGE_MS } from "../session"
import type { IdentityUser } from "./types"

const hash = (token: string) => createHash("sha256").update(token).digest("hex")

/** Issues the cookie token for a verified user. Only its hash is stored. */
export async function startSession(user: IdentityUser): Promise<string> {
  const token = randomBytes(32).toString("base64url")
  await db.insert(userSessions).values({
    tokenHash: hash(token),
    userId: user.id,
    email: user.email,
    name: user.name ?? null,
    expiresAt: new Date(Date.now() + SESSION_MAX_AGE_MS),
  })
  // Expired rows are never read again; drop this user's so the table doesn't grow forever.
  await db.delete(userSessions).where(and(eq(userSessions.userId, user.id), lt(userSessions.expiresAt, new Date())))
  return token
}

export async function findSessionUser(token: string): Promise<IdentityUser | null> {
  const [row] = await db
    .select({ id: userSessions.userId, email: userSessions.email, name: userSessions.name })
    .from(userSessions)
    .where(and(eq(userSessions.tokenHash, hash(token)), gt(userSessions.expiresAt, new Date())))
    .limit(1)
  return row ?? null
}

export async function endSession(token: string) {
  await db.delete(userSessions).where(eq(userSessions.tokenHash, hash(token)))
}

/** After a password reset: whoever held the old password (or a stolen cookie) must not stay signed in. */
export async function endUserSessions(userId: string) {
  await db.delete(userSessions).where(eq(userSessions.userId, userId))
}
