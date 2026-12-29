import { uploadToImageKit } from "@/lib/imagekit"
import { generateImage, ImageQuotaError, SEED_PHOTO_STYLE } from "@/lib/imagekit/generate"
import { saveGeneratedImage } from "@/lib/image-library"
import { reportMessage } from "../ops/monitoring"
import { chargeProjectPhotos } from "../credits/credits.service"
import { claimDueJobs, failTimedOutJobs, generatedFileName, generatedImageUrl, GENERATED_FOLDER, imageQueueEnabled, markDone, markFailed, MAX_ATTEMPTS, projectsReadyToCharge, retryAt, type ClaimedJob } from "./queue"
import { traceInBatch, traceSpan, type Batch } from "../tracing/context"
import { randomUUID } from "node:crypto"

const CONCURRENCY = 3
const POLL_MS = 5_000
const RETRY_DELAY_S = [30, 120]
const MINUTE_MS = 60_000

let inflight = 0
let ticking = false
let started = false
/** Cloudflare's free allowance resets at 00:00 UTC: after a daily-limit error nothing is claimed until then. */
let pausedUntil = 0

/** One minute past the next 00:00 UTC, the moment the daily free allowance is back. */
export function nextQuotaReset(now: number): Date {
  const d = new Date(now)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) + MINUTE_MS)
}

async function generateAndUpload(job: ClaimedJob): Promise<{ paid: boolean; costInr: number }> {
  const { bytes, paid, costInr } = await traceSpan("step", "render photo", () => generateImage(`${job.description}, ${SEED_PHOTO_STYLE}`))
  // uniqueFileName false: the app already holds this exact URL, so the file must land at exactly this path.
  const uploaded = await traceSpan("step", "upload photo", () => uploadToImageKit({ file: bytes, fileName: generatedFileName(job.id), folder: GENERATED_FOLDER, tags: ["appforge", "generated-seed"], uniqueFileName: false }))
  await saveGeneratedImage({ jobId: job.id, imagekitFileId: uploaded.fileId, url: generatedImageUrl(job.id), description: job.description, category: job.category })
  return { paid, costInr }
}

/** Photos of one project made within this long of each other are listed as one turn. */
const BATCH_GAP_MS = 10 * MINUTE_MS
const batches = new Map<string, Batch & { lastAt: number }>()

function photoBatch(projectId: string): Batch {
  const now = Date.now()
  for (const [id, b] of batches) if (now - b.lastAt > BATCH_GAP_MS) batches.delete(id)
  const batch = batches.get(projectId) ?? { projectId, turnId: randomUUID(), name: "photos", startedAt: now, lastAt: now }
  batch.lastAt = now
  batches.set(projectId, batch)
  return batch
}

async function runJob(job: ClaimedJob): Promise<void> {
  try {
    const { paid, costInr } = await traceInBatch(photoBatch(job.projectId), "image", `photo ${job.id}`, job.description, async (span) => {
      const made = await generateAndUpload(job)
      span.set({ costInr: made.costInr, attrs: { paid: made.paid, attempt: job.attempts, url: generatedImageUrl(job.id) } })
      return made
    })
    // Only a paid photo that reached the app is charged (later, with the rest of its build), like a screen that built.
    await markDone(job.id, { paid, costInr: paid && costInr > 0 ? costInr : null })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (e instanceof ImageQuotaError) {
      pausedUntil = nextQuotaReset(Date.now()).getTime()
      await retryAt(job.id, new Date(pausedUntil), message, true)
      console.warn(`image jobs paused until ${new Date(pausedUntil).toISOString()}: ${message}`)
    } else if (job.attempts >= MAX_ATTEMPTS) {
      await markFailed(job.id, message)
      console.warn(`image job ${job.id} failed for good: ${message}`)
      reportMessage(`image job failed for good: ${message}`)
    } else {
      await retryAt(job.id, new Date(Date.now() + RETRY_DELAY_S[job.attempts - 1] * 1000), message)
    }
  }
}

async function chargeFinishedProjects(): Promise<void> {
  for (const projectId of await projectsReadyToCharge())
    await chargeProjectPhotos(projectId).catch((e) => console.error("charging for photos failed", projectId, e))
}

async function tick(): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    // Before the pause check: a job held for the daily reset still times out.
    const timedOut = await failTimedOutJobs()
    if (timedOut) console.warn(`${timedOut} image job(s) timed out`)
    await chargeFinishedProjects()
    if (Date.now() < pausedUntil) return
    const free = CONCURRENCY - inflight
    if (free <= 0) return
    for (const job of await claimDueJobs(free)) {
      inflight++
      void runJob(job)
        .catch((e) => console.error("image job bookkeeping failed", job.id, e))
        .finally(() => {
          inflight--
          wakeImageWorker()
        })
    }
  } catch (e) {
    console.warn("image worker poll failed:", e instanceof Error ? e.message : e)
  } finally {
    ticking = false
  }
}

/** Looks for due jobs now instead of at the next poll, e.g. right after a build queued some. */
export function wakeImageWorker(): void {
  if (started) void tick()
}

/** Starts the background poll; jobs live in the database, so a restart picks up whatever was left. No-op without an image provider and ImageKit. */
export function startImageWorker(): void {
  if (started || !imageQueueEnabled()) return
  started = true
  setInterval(() => void tick(), POLL_MS).unref()
  void tick()
}
