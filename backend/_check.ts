import "dotenv/config"
import { desc, eq } from "drizzle-orm"
import { db, otaUpdates } from "@/db"
const rows = await db.select({ id: otaUpdates.id, status: otaUpdates.status, message: otaUpdates.message, runUrl: otaUpdates.workflowRunUrl, runId: otaUpdates.workflowRunId, createdAt: otaUpdates.createdAt }).from(otaUpdates).where(eq(otaUpdates.projectId, "proj-1796307508556-99798e")).orderBy(desc(otaUpdates.createdAt)).limit(2)
console.log(JSON.stringify(rows))
process.exit(0)
