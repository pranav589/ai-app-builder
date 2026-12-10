import { identity } from "@/lib/identity";
import { DisposableEmailError, ensureUser, type PublicUser } from "@/lib/users";

export class ServiceUnavailableError extends Error {}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Users the identity provider confirmed recently, with their app row. Every
 * API request needs the signed-in user, and the lookup is two database round
 * trips (the session row, then the user row), so a short TTL removes most of
 * that without letting a revoked session live long: sign-out here drops the
 * entry immediately (forgetSession), and a session ended elsewhere is honored
 * within SESSION_TTL_MS. Nothing in the backend writes
 * the user row after signup, so serving it from here is safe; a credit change
 * made directly in the database shows up within the same window.
 */
const SESSION_TTL_MS = 30_000;
const MAX_CACHED_SESSIONS = 1_000;
const sessions = new Map<string, { user: PublicUser; expires: number }>();

export function forgetSession(token: string) {
  sessions.delete(token);
}

async function sessionUser(token: string): Promise<PublicUser | null> {
  const hit = sessions.get(token);
  if (hit && hit.expires > Date.now()) return hit.user;
  sessions.delete(token);
  const authUser = await identity.getSessionUser(token);
  if (!authUser) return null;
  // A throwaway address is refused an account, so a token for one is no session.
  const user = await ensureUser(authUser).catch((e) => {
    if (e instanceof DisposableEmailError) return null;
    throw e;
  });
  if (!user) return null;
  if (sessions.size >= MAX_CACHED_SESSIONS) sessions.delete(sessions.keys().next().value!);
  sessions.set(token, { user, expires: Date.now() + SESSION_TTL_MS });
  return user;
}

/**
 * The signed-in user for this request.
 * Returns null ONLY when the visitor is definitely signed out (no session, or the identity
 * provider says the session is gone). A transient failure there or in the database is retried
 * once, then thrown as ServiceUnavailableError.
 */
export async function getCurrentUser(explicitToken?: string | null): Promise<PublicUser | null> {
  const token = explicitToken ?? null;
  if (!token) return null;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const user = await sessionUser(token);
      // A just-issued session can briefly read as empty; confirm once before giving up.
      if (!user && attempt === 0) {
        await wait(250);
        continue;
      }
      return user;
    } catch (e) {
      lastError = e;
      if (attempt === 0) await wait(250);
    }
  }
  console.error("getCurrentUser failed", lastError);
  throw new ServiceUnavailableError("Could not verify the session");
}
