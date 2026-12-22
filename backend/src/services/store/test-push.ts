import { eq } from "drizzle-orm"
import { db, projectAppIdentities, projects, users } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { getBackend, readEnv } from "../app-backend/app-backend"
import { appSql } from "../app-backend/postgres-data/pool"

// A push to the creator's own phone running their published Android app, so a missing or mismatched Firebase key shows
// up here rather than as silence in front of their users. Sent from this server: the app's database only sends on
// its rules.

const EXPO = "https://exp.host/--/api/v2/push"
/** Firebase errors show up in the receipt, which Expo has a few seconds after the send. */
const RECEIPT_DELAY_MS = 5000

export class TestPushError extends Error {
  constructor(message: string, public status = 409) {
    super(message)
  }
}

type Ticket = { status: "ok" | "error"; id?: string; message?: string; details?: { error?: string } }

const FIREBASE_ERRORS: Record<string, string> = {
  InvalidCredentials: "Expo has no working Firebase key for this app. Upload the Firebase key on expo.dev (step 4) and try again.",
  MismatchSenderId: "The Firebase key on Expo and google-services.json come from different Firebase projects. Use one project for both, then make a new build.",
  DeviceNotRegistered: "That phone no longer has the app. Open the app on your phone, sign in and try again.",
}

const failure = (t: Ticket) => FIREBASE_ERRORS[t.details?.error ?? ""] ?? `Expo couldn't deliver it: ${t.message ?? t.details?.error ?? "unknown error"}.`

async function expo<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${EXPO}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) })
  if (!res.ok) throw new TestPushError("Expo's push service didn't answer. Try again in a minute.", 502)
  return ((await res.json()) as { data: T }).data
}

/** The published app's push tokens of the app account with the creator's email. */
async function creatorPhones(projectId: string, userId: string, easProjectId: string): Promise<{ tokens: string[]; email: string }> {
  const [[project], [user], backend] = await Promise.all([
    db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1),
    db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1),
    getBackend(projectId),
  ])
  const doc = readAppDoc(project?.previewScreens)
  const email = user?.email ?? ""
  if (!backend || backend.provider !== "supabase" || doc.backend.provider !== "supabase" || !doc.backend.direct) {
    throw new TestPushError("Pushes are sent by the app's Supabase: connect it to Supabase directly first.")
  }
  try {
    const rows = await appSql(projectId, readEnv(backend))<{ token: string }[]>`
      select t.token from public.app_push_tokens t join auth.users u on u.id = t.user_id
      where t.expo_project = ${easProjectId} and lower(u.email) = lower(${email})`
    return { tokens: rows.map((r) => r.token), email }
  } catch (e) {
    // 42P01: the push tables aren't there until the app's schema has synced with its rules.
    if ((e as { code?: string }).code === "42P01") throw new TestPushError("Push isn't set up in the app's database yet. Open the app in the workspace so its database updates, then try again.")
    throw e
  }
}

export async function sendTestPush(projectId: string, userId: string): Promise<{ sent: number }> {
  const [identity] = await db.select({ easProjectId: projectAppIdentities.easProjectId }).from(projectAppIdentities).where(eq(projectAppIdentities.projectId, projectId)).limit(1)
  if (!identity?.easProjectId) throw new TestPushError("Build the Android app first: the test goes to the app installed from your build.")
  const { tokens, email } = await creatorPhones(projectId, userId, identity.easProjectId)
  if (!tokens.length) throw new TestPushError(`No phone yet. Install the app from your latest build, sign in with ${email}, allow notifications, then try again.`)

  const tickets = await expo<Ticket[]>("send", tokens.map((to) => ({ to, title: "Test from Tendril", body: "Push notifications work.", sound: "default" })))
  const refused = tickets.find((t) => t.status === "error")
  if (refused) throw new TestPushError(failure(refused))
  const ids = tickets.flatMap((t) => (t.id ? [t.id] : []))
  await new Promise((r) => setTimeout(r, RECEIPT_DELAY_MS))
  const receipts = await expo<Record<string, Ticket>>("getReceipts", { ids })
  const failed = Object.values(receipts).find((r) => r.status === "error")
  if (failed) throw new TestPushError(failure(failed))
  return { sent: tokens.length }
}
