// What every generated Edge Function of an app's server side starts with: CORS and JSON replies, an admin client
// (with the project's secret key, which only functions hold) and who a call counts against for the limits.
export const FUNCTION_PRELUDE = `const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "content-type": "application/json",
}
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers })
const fail = (status: number, error: string, message: string) => reply(status, { error, message })

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } })

/** The signed-in person, else the address the call came from: whose calls count against the limit. */
async function callerOf(req: Request): Promise<string> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "")
  if (token.split(".").length === 3) {
    const { data } = await admin.auth.getUser(token)
    if (data.user) return "user:" + data.user.id
  }
  return "ip:" + (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim()
}`
