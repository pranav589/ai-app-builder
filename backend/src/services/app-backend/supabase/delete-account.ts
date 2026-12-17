import { BUCKET } from "./schema-sql"

// The one thing a direct app can't do with its publishable key: removing the signed-in user. This Edge Function runs
// in the creator's project with its secret key. Nothing in it depends on the app, so it never needs redeploying.

export const DELETE_ACCOUNT = "delete-account"

export const DELETE_ACCOUNT_SOURCE = `// Deletes the calling user's files and account; their records go with it (owner_id cascades).
import { createClient } from "npm:@supabase/supabase-js@2"

const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "content-type": "application/json",
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers })

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers })
  if (req.method !== "POST") return reply(405, { error: "Use POST." })

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } })
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "")
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) return reply(401, { error: "Sign in first." })

  const bucket = admin.storage.from(${JSON.stringify(BUCKET)})
  for (;;) {
    const listed = await bucket.list(data.user.id, { limit: 1000 })
    if (listed.error || !listed.data.length) break
    const removed = await bucket.remove(listed.data.map((f) => data.user.id + "/" + f.name))
    // Nothing removed (a folder, which only holds a name) would be listed again forever.
    if (removed.error || !removed.data.length) break
  }

  const deleted = await admin.auth.admin.deleteUser(data.user.id)
  return deleted.error ? reply(400, { error: "Your account couldn't be deleted." }) : reply(200, { ok: true })
})
`
