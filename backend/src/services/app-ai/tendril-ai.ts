import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { eq } from "drizzle-orm"
import type { ChatCompletionChunk } from "openai/resources/chat/completions"
import { z } from "zod"

import { appAiAccess, db, llmUsage, projects, users } from "@/db"
import { AI_MAX_TOKENS, MAX_AI_IMAGE_BYTES, MAX_AI_TEXT, MAX_CHAT_TURNS } from "@app/shared/manifest/ai-client"
import { MAX_AI_IMAGES, MAX_AI_INPUTS, MAX_SAMPLE_BYTES } from "@app/shared/manifest/server"
import { gatewayClient, getFastModel, modelNameOf, reasoningEffort, reasoningProviderData } from "../agent/config"
import { chargeAppAi } from "../credits/credits.service"
import { usageRow, type RawUsage } from "../usage/record"

// Tendril's AI for generated apps: an app's server side (the AI function its backend provider deploys) sends the model
// messages here with the app's token, and the project's owner pays for each call in credits. The app's server already
// limits each person's calls; the daily cap here bounds what a leaked token or a busy app can cost the owner.

/** A refusal the app's server passes on to the app as `{ error: code, message }`. */
export class AppAiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

/** Credits a new app may spend a day on Tendril's AI, until its creator changes it. */
export const DEFAULT_DAILY_CAP = 20

export const utcDay = (at = new Date()) => at.toISOString().slice(0, 10)
export const newToken = () => randomBytes(32).toString("base64url")
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex")
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))

const IMAGE_URL = /^(data:image\/(png|jpe?g|webp|gif);base64,|https:\/\/)/
const part = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().max(MAX_AI_TEXT + 100) }),
  z.object({ type: z.literal("image_url"), image_url: z.object({ url: z.string().max(Math.ceil(MAX_AI_IMAGE_BYTES * 1.37)).regex(IMAGE_URL) }) }),
])
const message = z.discriminatedUnion("role", [
  // A task's instructions plus the JSON shape it answers in.
  z.object({ role: z.literal("system"), content: z.string().max(2500 + MAX_SAMPLE_BYTES) }),
  z.object({ role: z.literal("assistant"), content: z.string().max(MAX_AI_TEXT) }),
  z.object({ role: z.literal("user"), content: z.union([z.string().max(MAX_AI_TEXT), z.array(part).min(1).max(2 * MAX_AI_INPUTS)]) }),
])
const request = z.object({
  messages: z.array(message).min(1).max(MAX_CHAT_TURNS + 1),
  json: z.boolean().default(false),
  stream: z.boolean().default(false),
  maxTokens: z.number().int().min(1).max(AI_MAX_TOKENS).default(AI_MAX_TOKENS),
})

const imageCount = (messages: z.infer<typeof message>[]) =>
  messages.reduce((n, m) => n + (Array.isArray(m.content) ? m.content.filter((p) => p.type === "image_url").length : 0), 0)

/** The whole answer, or, when the app's server asked for a stream, its text as it is written. */
export type AppAnswer = { text: string } | { pieces: AsyncIterable<string> }

const noAnswer = () => new AppAiError(502, "upstream", "The AI didn't answer. Try again.")

/** Passes the text on and settles the bill at the end, so it must be read to the end even when nobody listens any more. */
async function* piecesOf(chunks: AsyncIterable<ChatCompletionChunk>, settle: (usage: RawUsage | undefined) => Promise<void>) {
  let usage: RawUsage | undefined
  try {
    for await (const chunk of chunks) {
      usage = (chunk.usage as RawUsage | null | undefined) ?? usage
      const text = chunk.choices[0]?.delta?.content
      if (text) yield text
    }
  } catch {
    throw noAnswer()
  }
  await settle(usage)
}

/** Runs one model call for an app that chose Tendril's AI and charges its owner. Every refusal comes before the first word. */
export async function answerForApp(projectId: string, authorization: string | undefined, body: unknown): Promise<AppAnswer> {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1]
  const [access] = token
    ? await db
        .select({ tokenHash: appAiAccess.tokenHash, dailyCap: appAiAccess.dailyCap, day: appAiAccess.day, spentToday: appAiAccess.spentToday, userId: projects.userId, credits: users.credits })
        .from(appAiAccess)
        .innerJoin(projects, eq(projects.id, appAiAccess.projectId))
        .leftJoin(users, eq(users.id, projects.userId))
        .where(eq(appAiAccess.projectId, projectId))
        .limit(1)
    : []
  if (!access || !sameHash(access.tokenHash, hashToken(token!))) throw new AppAiError(401, "token", "The app's AI isn't connected to Tendril any more. Its creator can set it up again in Tendril.")

  const parsed = request.safeParse(body)
  if (!parsed.success || imageCount(parsed.data.messages) > MAX_AI_IMAGES) throw new AppAiError(400, "input", "The AI request isn't valid.")
  if (!access.userId || (access.credits ?? 0) <= 0) throw new AppAiError(402, "no_credits", "The app's AI is out of credits. Its creator can add more in Tendril.")
  const spent = access.day === utcDay() ? access.spentToday : 0
  if (spent >= access.dailyCap) throw new AppAiError(429, "ai_cap", "The app's AI has reached today's limit. Try again tomorrow.")

  const { userId } = access
  const { messages, json, stream, maxTokens } = parsed.data
  const model = modelNameOf(getFastModel())
  const started = Date.now()
  const settle = async (usage: RawUsage | undefined) => {
    await db
      .insert(llmUsage)
      .values({ ...usageRow(usage ?? {}, { agent: "app-ai", model, ms: Date.now() - started }), projectId, step: "app-ai" })
      .catch((e) => console.warn("recording app AI usage failed", e instanceof Error ? e.message : e))
    await chargeAppAi(projectId, userId, typeof usage?.cost === "number" ? usage.cost : null, utcDay())
  }
  // Left to itself the model can spend the whole limit on hidden thinking: a long question was answered with nothing, and billed.
  const call = { model, messages, max_tokens: maxTokens, reasoning_effort: reasoningEffort(), ...reasoningProviderData(), ...(json ? { response_format: { type: "json_object" as const } } : {}) }
  const client = gatewayClient().chat.completions
  if (stream) {
    const chunks = await client.create({ ...call, stream: true, stream_options: { include_usage: true } }).catch(() => Promise.reject(noAnswer()))
    return { pieces: piecesOf(chunks, settle) }
  }
  const answer = await client.create(call).catch(() => Promise.reject(noAnswer()))
  await settle(answer.usage as RawUsage | undefined)
  return { text: answer.choices[0]?.message?.content ?? "" }
}
