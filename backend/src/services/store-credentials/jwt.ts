import { sign } from "node:crypto"

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")

/**
 * A signed JWT. ES256 signatures must be the raw r||s pair (JOSE), not Node's default DER encoding; RS256 is
 * PKCS#1 v1.5, Node's default for RSA keys.
 */
export function signJwt(alg: "ES256" | "RS256", header: Record<string, string>, payload: Record<string, unknown>, privateKeyPem: string): string {
  const input = `${part({ alg, typ: "JWT", ...header })}.${part(payload)}`
  const signature = sign("sha256", Buffer.from(input), alg === "ES256" ? { key: privateKeyPem, dsaEncoding: "ieee-p1363" } : privateKeyPem)
  return `${input}.${signature.toString("base64url")}`
}
