// Checks each catalog animation's Lottie file and uploads it to ImageKit at the
// path the generated apps load it from (shared/animation/catalog.ts).
// Usage: npm run upload:animations -- <dir>   (<dir> holds each entry's `file`, e.g. <dir>/meteocons/clear-day.json)
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { ANIMATION_BASE_URL, ANIMATIONS } from "@app/shared/animation/catalog"
import { isImageKitConfigured, uploadToImageKit } from "@/lib/imagekit"

const MAX_BYTES = 150_000
const REMOTE_FOLDER = `/${new URL(ANIMATION_BASE_URL).pathname.replace(/^\/[^/]+\//, "").replace(/\/$/, "")}`

/** Problems that would make a file unsafe or too heavy to ship inside every app that shows it; empty when it is fine. */
export function lottieProblems(raw: string): string[] {
  if (raw.length > MAX_BYTES) return [`${raw.length} bytes is over the ${MAX_BYTES} byte limit`]
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return ["not valid JSON"]
  }
  const doc = json as { v?: unknown; fr?: unknown; op?: unknown; w?: unknown; h?: unknown; layers?: unknown; assets?: unknown }
  if (typeof doc.v !== "string" || typeof doc.fr !== "number" || typeof doc.op !== "number" || typeof doc.w !== "number" || typeof doc.h !== "number" || !Array.isArray(doc.layers))
    return ["not a Lottie document (needs v, fr, op, w, h and layers)"]
  const problems: string[] = []
  // An expression is JavaScript run by the player; an image asset is a second file (or a large inline one).
  if (/"x":\s*"/.test(raw)) problems.push("contains expressions")
  if (Array.isArray(doc.assets) && doc.assets.some((a) => a && typeof a === "object" && "p" in a)) problems.push("contains image assets")
  return problems
}

export async function uploadAnimations(sourceDir: string) {
  if (!isImageKitConfigured()) throw new Error("ImageKit credentials not configured (IMAGEKIT_PUBLIC_KEY and IMAGEKIT_PRIVATE_KEY).")
  // All files are checked before the first upload, so a bad one never leaves a half-uploaded set.
  const files = ANIMATIONS.map((a) => {
    const file = path.resolve(sourceDir, a.file)
    if (!fs.existsSync(file)) throw new Error(`${a.name}: ${file} does not exist`)
    const raw = fs.readFileSync(file, "utf8")
    const problems = lottieProblems(raw)
    if (problems.length) throw new Error(`${a.name} (${a.file}): ${problems.join(", ")}`)
    return { entry: a, raw }
  })
  for (const { entry, raw } of files) {
    const folder = `${REMOTE_FOLDER}/${path.posix.dirname(entry.file)}`
    const res = await uploadToImageKit({ file: Buffer.from(raw), fileName: path.posix.basename(entry.file), folder, tags: ["animation", entry.category], uniqueFileName: false })
    if (res.fileId.startsWith("sim_")) throw new Error("ImageKit returned a simulated ID; valid credentials required")
    console.log(`[UPLOADED] ${entry.name} -> ${res.url}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2]
  if (!dir) {
    console.error("Usage: npm run upload:animations -- <dir>")
    process.exit(1)
  }
  uploadAnimations(dir).catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
