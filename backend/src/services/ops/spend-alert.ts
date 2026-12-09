import { sql } from "drizzle-orm"
import { db } from "@/db"
import { reportMessage } from "./monitoring"

const CHECK_EVERY_MS = 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

/** Tells when the last 24 hours of model spend crossed the limit, once per day so a long spike doesn't repeat hourly. */
export function shouldAlert(spentInr: number, limitInr: number, lastAlertAt: number | null, now: number): boolean {
  if (!(limitInr > 0) || spentInr <= limitInr) return false
  return lastAlertAt === null || now - lastAlertAt >= DAY_MS
}

async function spentLast24h(): Promise<number> {
  const rows = await db.execute<{ inr: number }>(sql`select coalesce(sum(cost_inr), 0)::float8 as inr from llm_usage where created_at > now() - interval '24 hours'`)
  return rows[0]?.inr ?? 0
}

/** Alerts when model spend in the last 24 hours exceeds DAILY_SPEND_ALERT_INR. Unset: no check. */
export function startSpendAlert() {
  const limit = Number(process.env.DAILY_SPEND_ALERT_INR)
  if (!(limit > 0)) return
  let lastAlertAt: number | null = null
  const check = async () => {
    const spent = await spentLast24h()
    if (!shouldAlert(spent, limit, lastAlertAt, Date.now())) return
    lastAlertAt = Date.now()
    const message = `Model spend in the last 24h is INR ${spent.toFixed(2)}, over the INR ${limit} alert limit.`
    console.error(message)
    reportMessage(message)
  }
  const run = () => check().catch((e) => console.error("spend alert check failed", e))
  void run()
  setInterval(run, CHECK_EVERY_MS).unref()
}
