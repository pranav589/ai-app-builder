import { createPrivateKey } from "node:crypto"
import { StoreCredentialError } from "./errors"
import { signJwt } from "./jwt"

export type GoogleServiceAccount = { clientEmail: string; json: string }

const TOKEN_URL = "https://oauth2.googleapis.com/token"
const SCOPE = "https://www.googleapis.com/auth/androidpublisher"

/** Checks a Google Cloud service-account key file (JSON) has what Google Play uploads need. */
export function parseServiceAccount(text: unknown): GoogleServiceAccount & { privateKey: string } {
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(typeof text === "string" ? text : "") as Record<string, unknown>
  } catch {
    throw new StoreCredentialError("That isn't a service-account key file. Paste the whole JSON file you downloaded from Google Cloud.")
  }
  const clientEmail = typeof doc.client_email === "string" ? doc.client_email : ""
  const privateKey = typeof doc.private_key === "string" ? doc.private_key : ""
  if (doc.type !== "service_account" || !clientEmail || !privateKey) {
    throw new StoreCredentialError("That JSON isn't a service-account key: it needs type \"service_account\", client_email and private_key.")
  }
  try {
    createPrivateKey(privateKey)
  } catch {
    throw new StoreCredentialError("The key file's private_key can't be read. Download a new key from Google Cloud.")
  }
  return { clientEmail, privateKey, json: JSON.stringify(doc) }
}

/**
 * Proves Google accepts the key by exchanging it for an access token. That doesn't touch Play (opening a Play edit
 * would cancel one a submission has open), so it can't prove the account was invited to Play Console.
 */
export async function checkServiceAccount(sa: { clientEmail: string; privateKey: string }): Promise<void> {
  const now = Math.floor(Date.now() / 1000)
  const assertion = signJwt("RS256", {}, { iss: sa.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 300 }, sa.privateKey)
  let res: Response
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    })
  } catch {
    throw new StoreCredentialError("We couldn't reach Google to check the key. Try again.", 502)
  }
  if (res.ok) return
  if (res.status === 400 || res.status === 401) {
    throw new StoreCredentialError("Google refused this key. It may have been deleted or disabled; download a new key from Google Cloud.")
  }
  throw new StoreCredentialError(`Google answered ${res.status} while checking the key. Try again.`, 502)
}
