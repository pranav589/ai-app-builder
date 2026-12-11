import { isImageKitConfigured, uploadToImageKit } from "./index"

/** Preset styles for AI image generation. */
export const AI_IMAGE_STYLES: Record<string, string> = {
  photo: "photorealistic, cinematic lighting, ultra-detailed 8k, professional photography",
  minimal3d: "clean modern 3D render, minimalist pastel colors, smooth claymorphism, soft ambient shadows",
  illustration: "modern app vector illustration, vibrant, stylish, flat design, clean geometry",
  isometric: "isometric 3D view, clean studio lighting, detailed miniature aesthetic, modern tech",
  cyberpunk: "vibrant neon cyberpunk, glowing accents, dark moody background, futuristic aesthetic",
  watercolor: "soft organic watercolor painting, delicate brushstrokes, artistic, calming palette",
}

/** What seed photos for a generated app look like: a plain, natural photograph, never text or a watermark. */
export const SEED_PHOTO_STYLE = "professional photograph, natural light, high detail, no text, no watermark"

/** Seed photos are served resized: the 1024px original is 500-850 KB, which is too heavy for a phone list. */
export const SEED_PHOTO_TRANSFORM = "tr=w-800,q-80"

const CLOUDFLARE_MODEL = "@cf/black-forest-labs/flux-1-schnell"
const CLOUDFLARE_TIMEOUT_MS = 60_000

/** Thrown when Cloudflare's daily free allowance is used up: retrying before the 00:00 UTC reset is pointless. */
export class ImageQuotaError extends Error {}

export function isCloudflareConfigured(): boolean {
  return Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_WORKERS_AI_TOKEN)
}

/** Raw JPEG bytes for a prompt, from Cloudflare Workers AI (FLUX.1 schnell). */
export async function generateWithCloudflare(prompt: string): Promise<Buffer> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID
  const token = process.env.CLOUDFLARE_WORKERS_AI_TOKEN
  if (!account || !token) throw new Error("Cloudflare Workers AI is not configured")

  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${CLOUDFLARE_MODEL}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: prompt.slice(0, 2000), steps: 4 }),
    signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
  })
  const body = await res.text()
  if (!res.ok) {
    // 4006 is "daily free allocation used up"; other 429s are short bursts worth retrying soon.
    if (res.status === 429 && /4006|daily|allocation/i.test(body)) throw new ImageQuotaError("Cloudflare daily free allocation used up")
    throw new Error(`Cloudflare image generation failed (${res.status}): ${body.slice(0, 200)}`)
  }
  const image = (JSON.parse(body) as { result?: { image?: string } }).result?.image
  if (!image) throw new Error("Cloudflare returned no image")
  return Buffer.from(image, "base64")
}

/**
 * Generates an AI image based on user prompt, uploads it to ImageKit, and returns the ImageKit URL.
 *
 * Cloudflare Workers AI renders it when configured; otherwise pollinations.ai (free, no API key). The
 * project's own AI_BASE_URL gateway is chat-completions only (lib/agent/config.ts), so an
 * images/generations call there is never actually supported.
 */
export async function generateAiImage(prompt: string, styleKey?: string): Promise<{ url: string; prompt: string }> {
  const trimmed = prompt.trim()
  if (!trimmed) throw new Error("Prompt is required for AI image generation.")

  const styleModifier = styleKey && AI_IMAGE_STYLES[styleKey] ? `, ${AI_IMAGE_STYLES[styleKey]}` : ""
  const fullPrompt = `${trimmed}${styleModifier}`
  const upload = (file: string | Buffer) =>
    uploadToImageKit({ file, fileName: `ai_${Date.now()}.jpg`, folder: "/appforge/ai-generated", tags: ["appforge", "ai-generated", styleKey || "general"] })

  if (isCloudflareConfigured() && isImageKitConfigured()) {
    const uploaded = await upload(await generateWithCloudflare(fullPrompt))
    return { url: uploaded.url, prompt: trimmed }
  }

  const seed = Math.floor(Math.random() * 1000000)
  const sourceImageUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(fullPrompt)}?width=1024&height=1024&nologo=true&seed=${seed}`

  // Without real credentials, skip the network entirely: uploadToImageKit's
  // own no-key branch hands the pollinations URL straight back as "url".
  if (!isImageKitConfigured()) {
    const uploaded = await upload(sourceImageUrl)
    return { url: uploaded.url, prompt: trimmed }
  }

  // Fetched here rather than handed to ImageKit as a URL to fetch itself:
  // pollinations.ai generates synchronously (can take 10s+), which ImageKit's
  // own URL-fetch-on-upload frequently times out on ("not able to download
  // file from url"), so the upload would intermittently fail for no fault of
  // the image itself. A generous timeout here covers that generation time.
  const imgRes = await fetch(sourceImageUrl, { signal: AbortSignal.timeout(60_000) })
  if (!imgRes.ok) throw new Error(`pollinations.ai image generation failed (${imgRes.status})`)
  const uploaded = await upload(Buffer.from(await imgRes.arrayBuffer()))
  return { url: uploaded.url, prompt: trimmed }
}
