import { eq } from "drizzle-orm";
import { creditLedger, db, users, type User } from "@/db";
import type { IdentityUser } from "@/lib/identity";
import { isDisposableEmail } from "@app/shared/auth-validation";
import { SIGNUP_CREDITS } from "@app/shared/credits";

/** Thrown instead of creating an account (and granting its free credits) when the caller says no more are allowed. */
export class SignupLimitError extends Error {}

/** Thrown instead of creating an account for a throwaway email address. */
export class DisposableEmailError extends Error {}

export type PublicUser = Pick<User, "id" | "name" | "email" | "credits">;

function toPublic(u: User): PublicUser {
  return { id: u.id, name: u.name, email: u.email, credits: u.credits };
}

/**
 * Returns the app user for an identity-provider account, creating it on first sight.
 * The signup credits are only ever written by the INSERT of a brand-new row;
 * an existing row is never updated here, so signing in again cannot grant them twice.
 * `mayCreate` is asked only when a row would be created, so a returning user is never refused.
 */
export async function ensureUser(auth: IdentityUser, mayCreate?: () => boolean): Promise<PublicUser> {
  const email = auth.email.trim().toLowerCase();

  // The common case is a returning user: one read, no write.
  const [existing] = await db.select().from(users).where(eq(users.id, auth.id)).limit(1);
  if (existing) return toPublic(existing);
  if (isDisposableEmail(email)) throw new DisposableEmailError();
  if (mayCreate && !mayCreate()) throw new SignupLimitError();

  const created = await db
    .insert(users)
    .values({
      id: auth.id,
      email,
      name: auth.name?.trim() || email.split("@")[0],
      credits: SIGNUP_CREDITS,
    })
    .onConflictDoNothing()
    .returning({ id: users.id });
  if (created.length) {
    await db.insert(creditLedger).values({ userId: auth.id, amount: SIGNUP_CREDITS, kind: "signup" });
  }

  const [byId] = await db.select().from(users).where(eq(users.id, auth.id)).limit(1);
  if (byId) return toPublic(byId);

  // An older row for this email exists under a different id: use it as-is.
  const [byEmail] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (byEmail) return toPublic(byEmail);

  throw new Error("Failed to load or create user");
}
