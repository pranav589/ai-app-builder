import { createPrivateKey } from "node:crypto"
import { StoreCredentialError } from "./errors"
import { signJwt } from "./jwt"

export type AppleKey = { keyId: string; issuerId: string; p8: string }

const KEY_ID = /^[A-Z0-9]{10}$/
const ISSUER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Checks the shape of a team App Store Connect API key (Users and Access → Integrations). */
export function parseAppleKey(input: { keyId?: unknown; issuerId?: unknown; p8?: unknown }): AppleKey {
  const keyId = typeof input.keyId === "string" ? input.keyId.trim().toUpperCase() : ""
  const issuerId = typeof input.issuerId === "string" ? input.issuerId.trim().toLowerCase() : ""
  const p8 = typeof input.p8 === "string" ? input.p8.trim() + "\n" : ""
  if (!KEY_ID.test(keyId)) throw new StoreCredentialError("The key ID is the 10 letters and digits shown next to the key in App Store Connect.")
  if (!ISSUER_ID.test(issuerId)) throw new StoreCredentialError("The issuer ID is the long id shown above the keys list in App Store Connect.")
  try {
    if (createPrivateKey(p8).asymmetricKeyType !== "ec") throw new Error("not an EC key")
  } catch {
    throw new StoreCredentialError("That isn't an App Store Connect key file. Paste the whole .p8 file, including the BEGIN and END lines.")
  }
  return { keyId, issuerId, p8 }
}

/** An App Store Connect API token (Apple caps team-key tokens at 20 minutes). */
export function ascToken(key: AppleKey, now = Math.floor(Date.now() / 1000)): string {
  return signJwt("ES256", { kid: key.keyId }, { iss: key.issuerId, iat: now, exp: now + 15 * 60, aud: "appstoreconnect-v1" }, key.p8)
}

/** Proves the key works with one cheap read (list apps, limit 1). */
export async function checkAppleKey(key: AppleKey): Promise<void> {
  let res: Response
  try {
    res = await fetch("https://api.appstoreconnect.apple.com/v1/apps?limit=1", { headers: { authorization: `Bearer ${ascToken(key)}` } })
  } catch {
    throw new StoreCredentialError("We couldn't reach App Store Connect to check the key. Try again.", 502)
  }
  if (res.ok) return
  if (res.status === 401) throw new StoreCredentialError("App Store Connect refused this key. Check the key ID, issuer ID and .p8 file, and that the key isn't revoked.")
  if (res.status === 403) throw new StoreCredentialError("This key can't read your apps. Create a team key with the Admin role.")
  throw new StoreCredentialError(`App Store Connect answered ${res.status} while checking the key. Try again.`, 502)
}
