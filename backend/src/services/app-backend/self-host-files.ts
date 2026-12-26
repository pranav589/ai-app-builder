import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import type { FileMap } from "@app/shared/verify/types"

// The "own it" half of a ZIP/GitHub export of an app with a connected backend:
// a small Node server (server/) that holds the provider's credentials from its
// own .env and answers the same calls the hosted route does. Its data logic is
// not rewritten here: the files are copied from the builder's own source, so
// the exported server can't drift from what the preview runs. A provider only
// names its own files, env variables and packages (SelfHostSpec).

/** What one provider adds to the server. Its files must include a services.ts exporting appServices and readFile. */
export type SelfHostSpec = {
  /** [source under backend/, path in the export]. */
  files: [string, string][]
  /** The provider's env variables the server reads (besides DATABASE_URL and DIRECT_URL). */
  envKeys: string[]
  /** The provider's lines of server/.env.example. */
  envExample: string
  /** npm packages the provider's files import (besides postgres and tsx). */
  dependencies: Record<string, string>
}

/** [source in this repo, path in the export], for everything every provider shares. */
const COMMON: [string, string][] = [
  ["src/services/app-backend/postgres-data/data.ts", "server/data.ts"],
  ["src/services/app-backend/postgres-data/pool.ts", "server/pool.ts"],
  ["src/services/app-backend/postgres-data/query-sql.ts", "server/query-sql.ts"],
  ["src/services/app-backend/uploads.ts", "server/uploads.ts"],
  ["src/services/app-backend/compose-services.ts", "server/compose-services.ts"],
  ["src/services/app-backend/app-ops.ts", "server/app-ops.ts"],
  ["src/services/app-backend/contract.ts", "server/contract.ts"],
  ["../shared/app-runtime/data-model-types.ts", "server/data-model-types.ts"],
  ["../shared/app-runtime/access.ts", "server/access.ts"],
  ["../shared/app-runtime/field-values.ts", "server/field-values.ts"],
  ["../shared/app-runtime/query.ts", "server/query.ts"],
]

// The imports a copied file has that don't resolve once flattened into server/.
const REWRITES: [string, string][] = [
  ['"@app/shared/app-runtime/data-model-types"', '"./data-model-types"'],
  ['"@app/shared/app-runtime/access"', '"./access"'],
  ['"@app/shared/app-runtime/field-values"', '"./field-values"'],
  ['"@app/shared/app-runtime/query"', '"./query"'],
  ['"../postgres-data/data"', '"./data"'],
  ['"./postgres-data/data"', '"./data"'],
  ['"../postgres-data/pool"', '"./pool"'],
  ['"../uploads"', '"./uploads"'],
  ['"../compose-services"', '"./compose-services"'],
  ['"../contract"', '"./contract"'],
]
const flatten = (text: string) => REWRITES.reduce((t, [from, to]) => t.replaceAll(from, to), text)

const HERE = path.dirname(fileURLToPath(import.meta.url))

function readSource(rel: string): string {
  const candidates = [
    path.resolve(process.cwd(), rel),
    path.resolve(process.cwd(), "backend", rel),
    // Unbundled (tsx, vitest): this file sits in src/services/app-backend/.
    path.resolve(HERE, "../../..", rel),
    // Bundled: everything is in dist/index.js.
    path.resolve(HERE, "..", rel),
  ]
  const found = candidates.find((c) => fs.existsSync(c)) ?? path.resolve(process.cwd(), rel)
  return flatten(fs.readFileSync(found, "utf8"))
}

const SERVER_INDEX = String.raw`// This app's backend, for running it yourself. It holds your backend
// credentials (from .env) and answers the data, sign-in and file calls the app
// makes, so no secret ever ships inside the app. See the README.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { readFileSync } from "node:fs"
import { timingSafeEqual } from "node:crypto"
import path from "node:path"
import { syncSchema } from "./data"
import { appServices, readFile } from "./services"
import { appOpFailure, runAppOp } from "./app-ops"
import { AppBackendError, type AppEnv } from "./contract"
import type { DataModel } from "./data-model-types"

const PORT = Number(process.env.PORT || 3001)
const PUBLIC_URL = (process.env.PUBLIC_URL || "http://localhost:" + PORT).replace(/\/+$/, "")
const APP_KEY = process.env.APP_KEY || ""
const MAX_BODY = 12 * 1024 * 1024

const ENV_KEYS = __ENV_KEYS__
const env: AppEnv = {}
for (const k of ENV_KEYS) if (process.env[k]) env[k] = process.env[k]!

if (!env.DATABASE_URL) fail("DATABASE_URL is not set. Copy .env.example to .env and fill it in (see the README).")
if (APP_KEY.length < 16) fail("APP_KEY must be a long random string (16+ characters). See .env.example.")

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

// The data model the app was generated with: collections (data/schema.json) and their sample records (data/seed.json).
const readData = (file: string) => JSON.parse(readFileSync(path.join(__dirname, "..", "data", file), "utf8"))
const schema = readData("schema.json") as Omit<DataModel["collections"][number], "seed">[]
const seed = readData("seed.json") as { hash: string; collections: Record<string, Record<string, unknown>[]>; settings: Record<string, unknown>; user: DataModel["user"] }
const model: DataModel = { hash: seed.hash, settings: seed.settings, user: seed.user, collections: schema.map((c) => ({ ...c, seed: seed.collections[c.name] ?? [] })) }

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, x-app-key, x-app-session",
  "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { ...CORS, "content-type": "application/json", "cache-control": "no-store" })
  res.end(JSON.stringify(body))
}

// A tiny path matcher, since this server has no router library: "/collections/:name/:id"
// against "/collections/tasks/t1" gives { name: "tasks", id: "t1" }; a non-match is null.
function match(pattern: string, pathname: string): Record<string, string> | null {
  const pParts = pattern.split("/").filter(Boolean)
  const uParts = pathname.split("/").filter(Boolean)
  if (pParts.length !== uParts.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < pParts.length; i++) {
    if (pParts[i].startsWith(":")) params[pParts[i].slice(1)] = decodeURIComponent(uParts[i])
    else if (pParts[i] !== uParts[i]) return null
  }
  return params
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on("data", (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) req.destroy()
      else chunks.push(c)
    })
    req.on("end", () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"))
        resolve(parsed && typeof parsed === "object" ? parsed : null)
      } catch {
        resolve(null)
      }
    })
    req.on("error", () => resolve(null))
  })
}

const sameKey = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

async function serveFile(res: ServerResponse, key: string) {
  try {
    const file = await readFile(env, key)
    res.writeHead(200, { ...CORS, "content-type": file.type, "cache-control": "private, max-age=86400, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" })
    res.end(Buffer.from(file.body))
  } catch (e) {
    send(res, e instanceof AppBackendError && e.status === 404 ? 404 : 503, { error: "Not found." })
  }
}

/** Runs one { op, ...args } call, the same as the hosted /api/app-runtime route does. */
async function callOp(req: IncomingMessage, body: Record<string, unknown> | null): Promise<{ status: number; body: { result: unknown } | { error: string } }> {
  try {
    const result = await runAppOp(
      {
        services: appServices({ projectId: "app", env, model, fileUrl: (key) => PUBLIC_URL + "/files/" + key, resetRedirect: PUBLIC_URL + "/" }),
        model,
        session: String(req.headers["x-app-session"] || ""),
        declaredOnly: true,
        appId: "app",
      },
      body
    )
    return { status: 200, body: { result } }
  } catch (e) {
    const failure = appOpFailure(e, String(body?.op))
    return { status: failure.status, body: { error: failure.error } }
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", PUBLIC_URL)
  const method = req.method || "GET"
  if (method === "OPTIONS") {
    res.writeHead(204, CORS)
    return res.end()
  }
  if (method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true })
  if (method === "GET" && url.pathname.startsWith("/files/")) return serveFile(res, decodeURIComponent(url.pathname.slice("/files/".length)))
  if (!sameKey(String(req.headers["x-app-key"] || ""), APP_KEY)) return send(res, 403, { error: "Wrong app key. EXPO_PUBLIC_APP_KEY must match APP_KEY in server/.env." })

  const body = await readBody(req)
  // Legacy: a pre-redesign exported app's lib/backend still calls this one endpoint.
  if (method === "POST" && url.pathname === "/data") {
    const { status, body: out } = await callOp(req, body)
    return send(res, status, out)
  }

  // REST routes: what a connected app's lib/api.ts actually calls -- see docs/api-reference.md.
  // An exported lib/backend/config.ts ends its address in "/data", which these paths then start with.
  const route = url.pathname.startsWith("/data/") ? url.pathname.slice("/data".length) : url.pathname
  let p: Record<string, string> | null
  let opBody: Record<string, unknown> | null = null
  if (method === "GET" && (p = match("/collections/:name", route))) opBody = { op: "list", collection: p.name }
  else if (method === "POST" && (p = match("/collections/:name", route))) opBody = { op: "insert", collection: p.name, values: body }
  else if (method === "POST" && (p = match("/collections/:name/query", route))) opBody = { ...body, op: "query", collection: p.name }
  else if (method === "GET" && (p = match("/collections/:name/:id", route))) opBody = { op: "get", collection: p.name, id: p.id }
  else if (method === "PATCH" && (p = match("/collections/:name/:id", route))) opBody = { op: "update", collection: p.name, id: p.id, patch: body }
  else if (method === "DELETE" && (p = match("/collections/:name/:id", route))) opBody = { op: "remove", collection: p.name, id: p.id }
  else if (method === "GET" && route === "/settings") opBody = { op: "settings" }
  else if (method === "PUT" && (p = match("/settings/:key", route))) opBody = { op: "setSetting", key: p.key, value: (body as { value?: unknown } | null)?.value }
  else if (method === "POST" && route === "/auth/sign-up") opBody = { op: "auth.signUp", ...body }
  else if (method === "POST" && route === "/auth/sign-in") opBody = { op: "auth.signIn", ...body }
  else if (method === "POST" && route === "/auth/sign-out") opBody = { op: "auth.signOut" }
  else if (method === "POST" && route === "/auth/reset-password") opBody = { op: "auth.resetPassword", ...body }
  else if (method === "GET" && route === "/auth/me") opBody = { op: "auth.current" }
  else if (method === "DELETE" && route === "/auth/me") opBody = { op: "auth.deleteAccount" }
  else if (method === "POST" && route === "/uploads") opBody = { op: "upload", dataUrl: (body as { dataUrl?: unknown } | null)?.dataUrl }

  if (!opBody) return send(res, 404, { error: "Not found." })
  const { status, body: out } = await callOp(req, opBody)
  // REST style: the bare result, not the { result } envelope /data answers with.
  send(res, status, "error" in out ? out : out.result)
})

// Creates the tables for your data model and fills the empty ones with sample data. Safe to run on every start.
syncSchema(env, model)
  .then(() => console.log("Database tables are ready."))
  .catch((e) => console.error("Couldn't set up the database tables (the server is still starting):", e instanceof Error ? e.message : e))

server.listen(PORT, () => console.log("Backend listening on " + PUBLIC_URL + " (POST /data)"))
`

const SERVER_ENV_HEAD = `# Copy this file to server/.env and fill it in. Never commit .env.

PORT=3001
# The address the app reaches this server at, used in the URLs of uploaded files.
# Locally use your computer's network IP (not localhost) so a phone can reach it;
# once deployed, use the public https URL.
PUBLIC_URL=http://localhost:3001

# Any long random string (16+ characters), e.g. the output of: openssl rand -base64 24
# The app sends it with every call; put the same value in EXPO_PUBLIC_APP_KEY.
APP_KEY=replace-with-a-long-random-string

`

const APP_ENV_EXAMPLE = `# Copy this file to .env to make the app use your own server (see README, Option B).
# Anything starting with EXPO_PUBLIC_ is bundled into the app: never put a secret here.
# Leave both lines commented out to keep using the backend the app was exported with.

# EXPO_PUBLIC_API_URL=http://192.168.1.20:3001/data
# EXPO_PUBLIC_APP_KEY=same-value-as-APP_KEY-in-server/.env
`

/** The self-host server (under server/), its .env templates, and the app-side .env template. */
export function selfHostFiles(spec: SelfHostSpec): FileMap {
  const files: FileMap = {
    "server/index.ts": SERVER_INDEX.replace("__ENV_KEYS__", JSON.stringify(["DATABASE_URL", "DIRECT_URL", ...spec.envKeys])),
    "server/package.json":
      JSON.stringify(
        {
          name: "app-backend",
          version: "1.0.0",
          private: true,
          scripts: { dev: "tsx --env-file=.env index.ts", start: "tsx index.ts" },
          engines: { node: ">=20.6" },
          dependencies: { postgres: "^3.4.5", tsx: "^4.19.0", ...spec.dependencies },
          devDependencies: { "@types/node": "^22.0.0" },
        },
        null,
        2
      ) + "\n",
    "server/.env.example": SERVER_ENV_HEAD + spec.envExample,
    ".env.example": APP_ENV_EXAMPLE,
  }
  for (const [from, to] of [...COMMON, ...spec.files]) files[to] = readSource(from)
  return files
}
