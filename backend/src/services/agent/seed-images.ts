// Fills blank "image" seed fields with photos, so a fresh build is populated with real-looking content
// instead of relying on the UI's tasteful-placeholder fallback. Two kinds of field value arrive here:
//  - a description the foundation agent wrote ("flat white, ceramic cup on a wooden table"): looked up in the
//    curated ImageKit library (every subject word must match); on a miss the field gets the final URL of a
//    photo that a background job (services/image-jobs) generates, so the build never waits for an AI image.
//    Until the file exists the app shows its themed placeholder and retries (kit "Photo"). Portraits are
//    library-only: a generated face isn't a person, so a miss there shows initials.
//  - a blank (an older build, or a seeds call that failed): the library lookup by the record's own title, as
//    before, with the collection's `category` as a hard filter and misses recorded.
// Only ever fills blanks and descriptions: an image a prior build or a manual edit already set is left untouched,
// and no description is ever left in the result.
import { findLibraryImage, findLibraryImageByDescription, isPortrait, recordMiss } from "@/lib/image-library"
import { enqueueImageJobs, generatedImageUrl, imageQueueEnabled, MAX_JOBS_PER_BUILD, newImageJobId, wakeImageWorker } from "@/lib/image-jobs"
import { blankImageDescriptions, isImageDescription } from "@app/shared/app-runtime/image-fields"
import type { DataModel } from "@app/shared/app-runtime/data-model"
import type { LiveRun } from "./registry"

// Lookups are database queries, so a few can run side by side.
const CONCURRENCY = 4

/** The seed record's own distinguishing text, for a short search query ("Merino Crew Sweater", not "r1a2b3 Clothing"). */
function subjectFor(record: Record<string, unknown>, collectionLabel: string): string {
  // Key order is the model's choice: without this a record that lists "cast" or a date first is searched by that.
  for (const key of ["title", "name"]) {
    const v = record[key]
    if (typeof v === "string" && v.trim()) return v.trim()
  }
  for (const [key, v] of Object.entries(record)) {
    if (key === "id" || key === "image") continue
    if (typeof v === "string" && v.trim()) return v.trim()
  }
  return collectionLabel
}

type Task = { ci: number; ri: number; field: string; subject: string; collectionLabel: string; category?: string; description?: string }

async function noteMiss(query: string, collectionLabel: string, subject: string) {
  try {
    await recordMiss(query, collectionLabel, subject)
  } catch (e) {
    console.warn("recordMiss failed:", e instanceof Error ? e.message : e)
  }
}

async function fill(data: DataModel, run?: LiveRun): Promise<DataModel> {
  const tasks: Task[] = []
  data.collections.forEach((c, ci) => {
    const imageFields = c.fields.filter((f) => f.type === "image").map((f) => f.name)
    if (!imageFields.length) return
    c.seed.forEach((record, ri) => {
      for (const field of imageFields) {
        const value = record[field]
        const description = isImageDescription(value) ? value.trim() : undefined
        if (value && !description) continue
        tasks.push({ ci, ri, field, subject: subjectFor(record, c.label), collectionLabel: c.label, category: c.category, description })
      }
    })
  })
  if (!tasks.length) return data

  const collections = data.collections.map((c) => ({ ...c, seed: c.seed.map((r) => ({ ...r })) }))
  const usedIds = new Set<string>()
  const queued: { task: Task; id: string }[] = []
  // Needs a project to attach jobs to, and a renderer plus a host for the result.
  const canQueue = !!run?.projectId && imageQueueEnabled()
  let done = 0
  const queue = [...tasks]
  const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (let task = queue.shift(); task; task = queue.shift()) {
      const { description } = task
      try {
        const match = description
          ? await findLibraryImageByDescription(description, usedIds, task.category)
          : await findLibraryImage(task.subject, task.collectionLabel, usedIds, task.category)
        if (match?.url) {
          collections[task.ci].seed[task.ri][task.field] = match.url
        } else {
          await noteMiss(description ?? `${task.subject} ${task.collectionLabel}`.trim(), task.collectionLabel, task.subject)
          if (description && !isPortrait(description) && canQueue && queued.length < MAX_JOBS_PER_BUILD) {
            queued.push({ task, id: newImageJobId() })
          } else {
            console.warn("seed image search found nothing, leaving blank:", description ?? task.subject)
          }
        }
      } catch (e) {
        console.warn("seed image search failed, leaving blank:", task.subject, e instanceof Error ? e.message : e)
      } finally {
        done++
        run?.emit({ type: "status", text: `Finding product photos (${done}/${tasks.length})` })
      }
    }
  })
  await Promise.all(workers)

  if (queued.length) {
    try {
      // The jobs exist before their URLs are handed out: a URL with no job would never get a file.
      await enqueueImageJobs(run!.projectId, queued.map(({ task, id }) => ({ id, description: task.description!, category: task.category })))
      for (const { task, id } of queued) collections[task.ci].seed[task.ri][task.field] = generatedImageUrl(id)
      wakeImageWorker()
    } catch (e) {
      console.warn("queueing seed photos failed, leaving them blank:", e instanceof Error ? e.message : e)
    }
  }
  return { ...data, collections }
}

/**
 * Looks up and fills one photo per blank or described "image" field across a data model's seed records.
 * A record whose lookup fails is logged and left blank; one bad record doesn't fail the build, and no
 * description text is ever left in the returned model.
 */
export async function fillSeedImages(data: DataModel, run?: LiveRun): Promise<DataModel> {
  try {
    return blankImageDescriptions(await fill(data, run))
  } catch (e) {
    console.warn("filling seed images failed:", e instanceof Error ? e.message : e)
    return blankImageDescriptions(data)
  }
}
