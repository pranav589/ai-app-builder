// Phase 8: a small, fast classification step for the verified engine, run
// before the (slow, streaming) planner on every chat message once a project
// has a built app. Most chat messages are small edits to what's already
// there; routing them straight to the coder with focused context, instead
// of through a full planning pass, is what fixes.txt #2 and #4 are about.

import { z } from "zod"
import type { AppManifest } from "@app/shared/manifest/schema"
import type { AppTheme, ThemeChange } from "@app/shared/app-runtime/theme"
import type { ChangeSet } from "@app/shared/verify/types"
import { CONNECT_BACKEND_STEPS } from "@/lib/agent/ai-needs-backend"

export const ROUTES = ["question", "edit", "theme", "design_system", "tab_bar", "add_screen", "structure", "integration", "unsupported"] as const
export type Route = (typeof ROUTES)[number]

export type RouterReply = { route: Route; targets: string[]; answer?: string; theme?: ThemeChange; packages?: string[] }

export const ROUTER_INSTRUCTIONS = `You are a fast router in front of an AI app builder. Given the app's current screens and the user's latest message, call classify exactly once to pick exactly one route so the system can skip slow planning for an ordinary small edit.

Routes:
- question: the user is asking about the app, not asking to change it ("what screens does this have?", "where is the delete button?"). Answer it yourself in "answer" from the structure given. No files change.
- edit: a small, concrete change to one or more screens or components that already exist (text, layout, styling, a bug fix, a new field on an existing screen, using an npm package), or to who may see, add, edit or delete the records people already have in the app ("let any member edit any book", "only the owner can delete": target the screens those records are shown and changed on). List the screen ids it's about in "targets". When the person names an npm package to use or install (a name, "use date-fns", a npmjs.com link), or the change clearly needs one, put it in "packages" as "name" or "name@version": any package on npm can be added, so never refuse one, and never invent a name.
- theme: a change to the whole app's look that the theme tokens control: its colors (primary, accent, background, text...) or how rounded corners are across the app (buttons, cards, inputs). Put the change in "theme": only the colors that change, as hex values picked to match the request (e.g. "deep teal" -> "#0f766e"), and/or "radius" ("sharp" | "soft" | "round"; "round" for pill-like buttons). People say "accent color", "brand color", "main color" or "theme color" for the color of the buttons and highlights, which is "primary" (with "primarySoft" and "onPrimary" following it); change "accent" only when they clearly mean the secondary highlight color. Use "edit" instead when the change is to one screen's own layout or content.
- design_system: a change to how the whole app is drawn that colors and the global corner style don't cover: the shape or size of one kind of control everywhere (pill-shaped or square buttons, taller fields, a squarer card, rounder chips), or the type scale (bigger, smaller, lighter or bolder titles and body text everywhere), or the short success and error message shown after saving or deleting (the toast: its position, shape or icon), or a general "make the whole app feel more premium/refined/bolder" when it means those. Every screen follows at once. A request about one screen or one element is "edit", never this.
- tab_bar: how the app's bottom tab bar itself looks or moves: its shape (a floating pill, square, a raised or notched center), what the active tab looks like (a pill, a dot, a circle, a growing label), showing or hiding its labels, its own colors, its animation, or going back to the phone's standard bar. Which tabs it has, their names, order and icons is "structure". Tabs or chips inside a screen are "edit". With no bottom tabs (see the Tabs line), use "structure".
- add_screen: the user wants a new screen, tab or page added.
- structure: a change to navigation, the data model (not who may see or change its records: that is an edit), or several screens at once that is not a simple edit (renaming or reordering tabs, a field used across many screens, a broad redesign, push notifications about what other people do: "notify me when someone likes my photo").
- integration: the request needs a capability this app builder can't do yet (a live network integration other than calling an HTTP API (public, or one that needs a key the creator sets later); maps, camera, video, npm packages, reminders at a set time, push notifications about what other people do, payments and jobs on a clock are supported, so never this route; AI features in the app are too, once a backend is connected: see the Backend line). Explain in "answer" what's missing, and suggest the closest smaller version if there is one.
- unsupported: the request is unrelated to building this app, or too vague to act on ("make it better", "make it nicer", "surprise me"). Ask in "answer" for specifics; offer 2 or 3 concrete directions when you can think of good ones.

The conversation so far may be given. Read the latest message in light of it: "more", "again", "it", "that one", "the other screens", or "it's still the same, nothing changed" refer to the previous request, so route them like that request (usually "edit", with the same targets, including component files such as components/home/MiniPlayer.tsx when the earlier edit changed them). A follow-up like that is never "too vague".

When you are not confident between "edit" and "structure", or not confident at all, choose "structure": it goes through full planning, which is always correct, just slower.`

// Without this, "real accounts" or "save it to the database" reads as a live network integration the builder can't do.
const BACKEND_LINE = {
  local:
    `Backend: none connected yet. Data lives on the device and sign-in is local until the user connects one (the Connect Backend button); building sign-in, accounts or saved data is an ordinary edit, not an integration. AI features in the app (a smart tip, a summary, a chat assistant, reading a photo) run on the backend, so they can't be added yet: route them to integration and tell them in answer to connect the backend first: ${CONNECT_BACKEND_STEPS}, then ask again for the AI feature, named. Never say that the person needs a key of their own.`,
  connected: "Backend: connected (database, sign-in and file storage are live). Real accounts and synced data are built in, so asking for them is an ordinary edit, not an integration, and so are AI features in the app (a smart tip, a summary, a chat assistant, reading a photo).",
}

export function routerPrompt(manifest: AppManifest, message: string, theme?: AppTheme | null, backend: "local" | "connected" = "local", history = ""): string {
  const screens = Object.entries(manifest.screens)
    .map(([id, s]) => `- ${id} (${s.presentation}${s.collection ? `, about "${s.collection}"` : ""}): ${s.title}`)
    .join("\n")
  return `App structure:
Screens:
${screens || "(none yet)"}
${manifest.navigation.drawer ? "Side menu (no bottom tabs)" : "Tabs"}: ${manifest.navigation.tabs.join(", ") || "none"}
${theme ? `Current theme "${theme.name}" (${theme.mode}, radius ${theme.radius}): ${JSON.stringify(theme.colors)}\n` : ""}${BACKEND_LINE[backend]}

${history ? `${history}

` : ""}User's latest message:
${message}

Classify it now.`
}

const routeEnum = z.enum(ROUTES)

/** Parses the router's tagged reply. Null when the reply doesn't name a known route (the caller falls back to the planner). */
export function parseRouterReply(raw: string): RouterReply | null {
  const routeMatch = /<route>\s*([a-z_]+)\s*<\/route>/i.exec(raw)
  if (!routeMatch) return null
  const parsed = routeEnum.safeParse(routeMatch[1].trim().toLowerCase())
  if (!parsed.success) return null
  const targetsMatch = /<targets>([\s\S]*?)<\/targets>/i.exec(raw)
  const targets = (targetsMatch?.[1] ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
  const answerMatch = /<answer>([\s\S]*?)<\/answer>/i.exec(raw)
  const answer = answerMatch?.[1].trim()
  return { route: parsed.data, targets, answer: answer || undefined }
}

/** An edit that stopped to ask the person something, saved on that question's message so their answer can resume it. */
export type PendingEdit = {
  instruction: string
  targets: string[]
  /** A checked change waiting for the person's yes. It is kept whole, so a yes saves exactly what they were asked about. */
  approve?: ChangeSet
}

export function pendingEditOf(meta: unknown): PendingEdit | null {
  const p = (meta as { pendingEdit?: unknown } | null)?.pendingEdit as Partial<PendingEdit> | undefined
  if (!p || typeof p.instruction !== "string" || !Array.isArray(p.targets) || !p.targets.every((t) => typeof t === "string")) return null
  return { instruction: p.instruction, targets: p.targets, ...(p.approve && Array.isArray(p.approve.files) && Array.isArray(p.approve.manifestPatch) ? { approve: p.approve } : {}) }
}

/** A plain yes or no to a change waiting for approval. Anything with a condition ("yes, but only members") is neither, and goes back to the edit. */
export function plainAnswer(text: string): "yes" | "no" | null {
  const t = text.trim().toLowerCase()
  if (t.length > 80 || /\b(but|only|except|instead|unless|if)\b|\?/.test(t)) return null
  if (/^(yes|yeah|yep|yup|y|ok|okay|sure|go ahead|do it|please do|haan|ha|theek hai)\b/.test(t)) return /\b(no|not|don'?t)\b/.test(t) ? null : "yes"
  return /^(no|nope|nah|don'?t|do not|cancel|leave it|nahi)\b/.test(t) && t.split(/\s+/).length <= 5 ? "no" : null
}

// The answer alone ("(b)", "yes, do that") means nothing to an edit that never saw the question.
export function resumedInstruction(pending: PendingEdit, question: string, answer: string): string {
  return `${pending.instruction}

Before changing anything you asked the person:
${question}

They answered:
${answer}

Make the change now, following their answer.`
}
