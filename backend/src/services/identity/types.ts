// The builder's own sign-in (not a generated app's). Whatever implements this
// owns the session token kept in the session cookie, and the user id it
// returns becomes users.id, so a replacement must keep existing ids (or ship
// a migration that maps them).

export type IdentityUser = {
  id: string
  email: string
  name?: string | null
  image?: string | null
}

/** `message` is safe to show to the person signing in. */
export class IdentityError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string
  ) {
    super(message)
  }
}

export type IdentitySession = { token: string; user: IdentityUser }

/** Sign-up made the account but nobody is signed in until the emailed link is followed. */
export type ConfirmationPending = { confirmationSent: true }

export type OAuthProvider = "google" | "github"

export interface IdentityProvider {
  signUp(input: { name: string; email: string; password: string }): Promise<IdentitySession | ConfirmationPending>
  signIn(input: { email: string; password: string }): Promise<IdentitySession>
  /**
   * Where to send the browser to sign in with `provider`; it comes back to `redirectTo` carrying a one-time code for
   * signInWithCode. `codeChallenge` is the S256 challenge of a verifier only the browser that started the flow holds
   * (PKCE), so a code obtained in some other browser can't be redeemed here.
   */
  oauthUrl(provider: OAuthProvider, redirectTo: string, codeChallenge: string): string
  /** Redeems the code the browser got back from `oauthUrl` with its verifier, and turns the result into our own session. */
  signInWithCode(code: string, codeVerifier: string): Promise<IdentitySession>
  /** Emails a reset link that returns to `redirectTo` with a one-time code, bound to `codeChallenge` like oauthUrl's. Says nothing about whether the address has an account. */
  sendPasswordReset(email: string, redirectTo: string, codeChallenge: string): Promise<void>
  /** Redeems the reset code with its verifier, sets the new password, and signs the person in with a fresh session; every older session of theirs ends. */
  resetPassword(code: string, codeVerifier: string, password: string): Promise<IdentitySession>
  /** null when the token is no longer a live session; throws on a transient failure. */
  getSessionUser(token: string): Promise<IdentityUser | null>
  signOut(token: string): Promise<void>
}
