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

function isCloudflareConfigured(): boolean {
  return Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_WORKERS_AI_TOKEN)
}

/** Raw JPEG bytes for a prompt, from Cloudflare Workers AI (FLUX.1 schnell). */
async function generateWithCloudflare(prompt: string): Promise<Buffer> {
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

// Not Meta's muse-image-2: the gateway geo-blocks Meta's image models from India. Recraft's flash model renders a
// photo in about 4 s and follows the prompt closely (measured 2026-12-24 against flux.2-klein-4b, which is faster only by a second).
const gatewayImageModel = () => process.env.IMAGE_MODEL || "recraft/recraft-v4.1-flash-v2"
const GATEWAY_TIMEOUT_MS = 90_000

function isGatewayConfigured(): boolean {
  return Boolean(process.env.AI_API_KEY && process.env.AI_BASE_URL)
}

/** Image bytes for a prompt, from the platform's AI gateway (the same one the chat models use). Recraft returns WebP: ImageKit serves it as the JPEG the .jpg URL asks for. */
async function generateWithGateway(prompt: string): Promise<Buffer> {
  const res = await fetch(`${process.env.AI_BASE_URL}/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.AI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: gatewayImageModel(), prompt: prompt.slice(0, 2000), n: 1, size: "1024x1024" }),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  })
  const body = await res.text()
  if (!res.ok) throw new Error(`Gateway image generation failed (${res.status}): ${body.slice(0, 200)}`)
  const image = (JSON.parse(body) as { data?: { b64_json?: string }[] }).data?.[0]?.b64_json
  if (!image) throw new Error("Gateway returned no image")
  return Buffer.from(image, "base64")
}

export const isImageGenerationConfigured = () => isCloudflareConfigured() || isGatewayConfigured()

/**
 * Renders a prompt with the first provider that works. Production spends the gateway's credits first and keeps
 * Cloudflare's free allowance as the fallback; elsewhere it is the other way round, so local testing is free.
 */
export async function generateImage(prompt: string): Promise<Buffer> {
  const gateway = { configured: isGatewayConfigured(), run: generateWithGateway }
  const cloudflare = { configured: isCloudflareConfigured(), run: generateWithCloudflare }
  const order = process.env.NODE_ENV === "production" ? [gateway, cloudflare] : [cloudflare, gateway]
  const errors: unknown[] = []
  for (const provider of order) {
    if (!provider.configured) continue
    try {
      return await provider.run(prompt)
    } catch (e) {
      errors.push(e)
    }
  }
  // A quota error pauses every job until midnight UTC, so it is only reported when no other provider could have helped.
  throw errors.find((e) => !(e instanceof ImageQuotaError)) ?? errors[0] ?? new Error("No image provider is configured")
}

/**
 * Generates an AI image based on user prompt, uploads it to ImageKit, and returns the ImageKit URL.
 *
 * generateImage renders it when a provider is configured (Cloudflare Workers AI or the AI gateway); otherwise
 * pollinations.ai (free, no API key).
 */
export async function generateAiImage(prompt: string, styleKey?: string): Promise<{ url: string; prompt: string }> {
  const trimmed = prompt.trim()
  if (!trimmed) throw new Error("Prompt is required for AI image generation.")

  const styleModifier = styleKey && AI_IMAGE_STYLES[styleKey] ? `, ${AI_IMAGE_STYLES[styleKey]}` : ""
  const fullPrompt = `${trimmed}${styleModifier}`
  const upload = (file: string | Buffer) =>
    uploadToImageKit({ file, fileName: `ai_${Date.now()}.jpg`, folder: "/appforge/ai-generated", tags: ["appforge", "ai-generated", styleKey || "general"] })

  if (isImageGenerationConfigured() && isImageKitConfigured()) {
    const uploaded = await upload(await generateImage(fullPrompt))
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
