import { GithubApiError } from "./api"
import { markRevoked } from "./connect"

/** An error the error handler answers as `{ error: code, message }` with `status`. */
export const refuse = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code })

/** Runs GitHub calls for a user: an expired or revoked token marks the connection revoked and becomes a clear 401. */
export async function guardGithub<T>(userId: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof GithubApiError && (err.status === 401 || err.code === "auth_expired")) {
      await markRevoked(userId)
      throw refuse(401, "auth_expired", "GitHub authorization has expired. Please reconnect GitHub.")
    }
    throw err
  }
}
