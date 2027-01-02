import { createHash } from "node:crypto"
import { z } from "zod"

import { ELEVATION_LEVELS, LAYOUT_ARCHETYPE_IDS } from "@app/shared/agent/design"
import { FONT_PAIRING_IDS } from "@app/shared/app-project/fonts"
import { MAX_TOP_TABS } from "@app/shared/manifest/schema"
import { serverProblems, serverSchema, usesAi } from "@app/shared/manifest/server"
import { rolesById } from "@app/shared/app-runtime/roles"
import { hasSignIn } from "./sign-in"
import type { AppPlan, PlannedStep, PlanRole, PlanScreen, UserFlow } from "@app/shared/agent/types"

// The planner answers in prose and, when it proposes or revises a plan,
// appends one <plan>{json}</plan> block. When the user clearly approves the
// plan in chat it appends <approve/>. Neither tag is shown in the chat.

const HEX = /^#[0-9a-fA-F]{6}$/
const color = (fallback: string) =>
  z
    .string()
    .transform((v) => v.trim())
    .catch(fallback)
    .transform((v) => (HEX.test(v) ? v : fallback))

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "screen"

const strList = z
  .array(z.string())
  .catch([])
  .transform((a) => a.map((s) => s.trim()).filter(Boolean).slice(0, 12))

const screenSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(60),
  purpose: z.string().catch(""),
  keyElements: strList,
  navigatesTo: strList,
  presentation: z.enum(["tab", "stack", "modal"]).catch("stack"),
  icon: z.string().optional().catch(undefined),
  layout: z.enum(LAYOUT_ARCHETYPE_IDS).optional().catch(undefined),
  within: z.union([z.string().transform((s) => [s]), z.array(z.string())]).optional().catch(undefined),
  group: z.string().optional().catch(undefined),
  top: z.string().optional().catch(undefined),
  topLabel: z.string().trim().min(1).max(24).optional().catch(undefined),
  carries: z.array(z.string()).optional().catch(undefined),
  roles: z.array(z.string()).optional().catch(undefined),
  account: z.boolean().optional().catch(undefined),
})

const roleSchema = z.object({
  id: z.string(),
  label: z.string().trim().min(1).max(30),
  does: z.string().trim().catch(""),
  join: z.enum(["self", "given"]).catch("given"),
  grantedBy: z.array(z.string()).optional().catch(undefined),
})

const text = z.string().trim().min(1).max(60)
// Each step is one action; a step with two actions or a typo'd key fails its whole flow.
// Unused keys may arrive as null from the tool call, so those are removed first.
const withoutNulls = (v: unknown) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x != null)) : v)
const flowStepSchema = z.preprocess(withoutNulls, z.union([
  z.object({ open: text }).strict(),
  z.object({ press: text, on: text }).strict(),
  z.object({ enter: text, field: text, on: text }).strict(),
  z.object({ expect: z.literal("saved"), field: text.optional() }).strict(),
  z.object({ expect: z.literal("screen") }).strict(),
]))
const MAX_FLOW_STEPS = 10
const flowSchema = z.object({
  name: z.string().trim().min(1).max(80),
  steps: z.array(flowStepSchema).min(1).max(MAX_FLOW_STEPS),
})

/** Screens one plan may build: a large app with five tabs plus its details, forms and settings. Builds take ~40 s per three screens. */
export const MAX_SCREENS = 20
const MAX_FLOWS = 4
/** Packages one plan or edit may add; each is an install on this server. */
export const MAX_PACKAGES = 5
/** Public APIs one plan may read. */
export const MAX_PLAN_APIS = 4

export const planSchema = z.object({
  appName: z.string().min(1).max(60),
  summary: z.string().catch(""),
  targetUsers: z.string().catch(""),
  coreFeatures: strList,
  design: z
    .object({
      style: z.string().catch("Clean and modern"),
      primaryColor: color("#1a4be0"),
      accentColor: color("#f59e0b"),
      backgroundColor: color("#f6f7f9"),
      surfaceColor: color("#ffffff"),
      textColor: color("#111111"),
      cornerRadius: z.enum(["sharp", "soft", "round"]).catch("soft"),
      typography: z.string().catch("System sans-serif"),
      fontPairing: z.enum(FONT_PAIRING_IDS).optional().catch(undefined),
      signature: z.string().optional().catch(undefined),
      imagery: z.string().optional().catch(undefined),
      elevation: z.enum(ELEVATION_LEVELS).optional().catch(undefined),
    })
    .catch({
      style: "Clean and modern",
      primaryColor: "#1a4be0",
      accentColor: "#f59e0b",
      backgroundColor: "#f6f7f9",
      surfaceColor: "#ffffff",
      textColor: "#111111",
      cornerRadius: "soft",
      typography: "System sans-serif",
    }),
  navigation: z.string().catch(""),
  drawer: z.boolean().optional().catch(undefined),
  screens: z.array(screenSchema).min(1),
  packages: z.array(z.string()).max(MAX_PACKAGES).optional().catch(undefined),
  apis: z.array(z.string().url().regex(/^(https|wss):\/\//)).max(MAX_PLAN_APIS).optional().catch(undefined),
  together: z.array(z.string().trim().min(1)).max(6).optional().catch(undefined),
  roles: z.array(roleSchema).optional().catch(undefined),
  currency: z.string().trim().toUpperCase().refine((code) => Intl.supportedValuesOf("currency").includes(code)).optional().catch(undefined),
  flows: z.array(z.unknown()).optional().catch(undefined),
  server: z.preprocess(decodedServer, serverSchema).optional().catch(undefined),
})

/** The plan's roles as the app can keep them, and each screen's share of them. */
function placeRoles(raw: PlanRole[] | undefined, asked: (string[] | undefined)[], screens: PlanScreen[]): PlanRole[] | undefined {
  // Roles belong to people who sign in; planning.ts asks again for a plan that has the one without the other.
  const kept = raw && hasSignIn(screens) ? rolesById(raw) : undefined
  if (!kept) return undefined
  // A top tab shows with its section, and the way in comes before anyone has a role.
  screens.forEach((s, i) => {
    const roles = (asked[i] ?? []).filter((role) => kept[role])
    if (roles.length && !s.top && !s.group) s.roles = roles
  })
  // Someone without a role needs somewhere to be: the first main screen then shows to everyone, its data still guarded.
  const mains = screens.filter((s) => s.presentation === "tab")
  if (mains.length && mains.every((s) => s.roles)) delete mains[0].roles
  return Object.entries(kept).map(([id, role]) => ({ id, ...role, does: raw!.find((r) => r.id === id)?.does ?? "" }))
}

/**
 * Where people sign out and delete their account, in an app they sign in to: the screen the planner chose, when everyone
 * signed in sees it, else the last main one that everyone sees. Left to the screens, a small app had it on none of them.
 */
function placeAccount(asked: (boolean | undefined)[], screens: PlanScreen[]): void {
  if (!hasSignIn(screens)) return
  const inside = (s: PlanScreen) => !s.group && !s.roles && !hasSignIn([{ ...s, purpose: "" }])
  const chosen = screens.find((s, i) => asked[i] && inside(s)) ?? screens.filter((s) => s.presentation === "tab" && inside(s)).at(-1) ?? screens.find((s) => s.presentation !== "modal" && inside(s))
  if (chosen) chosen.account = true
}

/**
 * Keeps the flows that can be played and prove something: every screen named
 * must be a planned one (by its id or name, as the planner wrote it; it is
 * rewritten to the normalized id), a saved field must be one entered before,
 * and there must be a result to expect after an action. A flow with a bad step
 * is dropped whole, since a flow missing a step tests something else.
 */
function normalizeFlows(raw: unknown[] | undefined, screenIdFor: Map<string, string>): UserFlow[] | undefined {
  if (!raw) return undefined
  const flows: UserFlow[] = []
  for (const item of raw) {
    const f = flowSchema.safeParse(item)
    if (!f.success) continue
    const steps: PlannedStep[] = []
    const entered = new Set<string>()
    let acted = false
    let proves = false
    for (const step of f.data.steps) {
      if ("expect" in step) {
        const field = "field" in step && step.field ? slug(step.field) : undefined
        if (!acted || (field && !entered.has(field))) break
        proves = true
        steps.push(step.expect === "screen" ? { expect: "screen" } : { expect: "saved", ...(field ? { field } : {}) })
        continue
      }
      const screen = screenIdFor.get(slug("open" in step ? step.open : step.on))
      if (!screen) break
      if ("open" in step) { steps.push({ open: screen }); continue }
      acted = true
      if ("press" in step) { steps.push({ press: slug(step.press), on: screen }); continue }
      entered.add(slug(step.field))
      steps.push({ enter: step.enter, field: slug(step.field), on: screen })
    }
    if (proves && steps.length === f.data.steps.length) flows.push({ name: f.data.name, steps })
    if (flows.length === MAX_FLOWS) break
  }
  return flows.length ? flows : undefined
}

/**
 * The planner sometimes sends the plan argument as a JSON string instead of an object (seen 2026-12-24/25),
 * occasionally encoded twice or wrapped in a ```json fence.
 */
export function decodedPlan(raw: unknown): unknown {
  let value = raw
  for (let i = 0; i < 2 && typeof value === "string"; i++) {
    try {
      value = JSON.parse(value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""))
    } catch {
      break
    }
  }
  return value
}

/** The text with the brackets it left open closed, in order. */
function withClosedBrackets(text: string): string {
  const open: string[] = []
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === "\\") i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === "{") open.push("}")
    else if (c === "[") open.push("]")
    else if (c === "}" || c === "]") open.pop()
  }
  return inString ? text : text + open.reverse().join("")
}

/** The plan's "server", a JSON string inside the plan's own JSON: the planner has left its last bracket off (seen 2027-01-01). */
function decodedServer(raw: unknown): unknown {
  const value = decodedPlan(raw)
  return typeof value === "string" ? decodedPlan(withClosedBrackets(value)) : value
}

/** Whether a plan came with roles that normalizePlan had to leave out for want of a way to sign in. */
export function rolesWithoutSignIn(raw: unknown): boolean {
  const roles = (decodedPlan(raw) as { roles?: unknown } | null)?.roles
  return Array.isArray(roles) && roles.length > 0 && !normalizePlan(raw)?.roles
}

/** What is wrong with the "server" a plan came with, when normalizePlan leaves it out for that; empty when it is fine or there is none. */
export function serverIssues(raw: unknown): string[] {
  const server = decodedServer((decodedPlan(raw) as { server?: unknown } | null)?.server)
  if (!server) return []
  const parsed = serverSchema.safeParse(server)
  if (!parsed.success) return parsed.error.issues.slice(0, 5).map((i) => `server.${i.path.join(".")}: ${i.message}`)
  return serverProblems(parsed.data).slice(0, 5).map((p) => `${p.path}: ${p.message}`)
}

/** For the log, a plan string that wouldn't decode: its length, why it didn't parse, and both ends. */
export function describeUnparsed(text: string): string {
  let reason = "parses, but not as a plan"
  try {
    decodedPlan(JSON.parse(text))
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e)
  }
  const flat = (s: string) => JSON.stringify(s)
  return `${text.length} chars, ${reason}; starts ${flat(text.slice(0, 160))} ... ends ${flat(text.slice(-160))}`
}

/** Validates a plan, filling gaps and giving every screen a unique stable id. */
export function normalizePlan(raw: unknown): AppPlan | null {
  const parsed = planSchema.safeParse(decodedPlan(raw))
  if (!parsed.success) return null
  const seen = new Set<string>()
  const screenIdFor = new Map<string, string>()
  const screens: PlanScreen[] = parsed.data.screens.slice(0, MAX_SCREENS).map((s) => {
    let id = slug(s.id || s.name)
    while (seen.has(id)) id = `${id}-2`
    seen.add(id)
    for (const key of [s.id, s.name]) if (key && !screenIdFor.has(slug(key))) screenIdFor.set(slug(key), id)
    return { id, name: s.name.trim(), purpose: s.purpose, keyElements: s.keyElements, navigatesTo: s.navigatesTo, presentation: s.presentation, icon: s.icon, layout: s.layout }
  })
  const { flows: rawFlows, drawer, server, roles: rawRoles, ...rest } = parsed.data
  const flows = normalizeFlows(rawFlows, screenIdFor)
  const tabs = screens.filter((s) => s.presentation === "tab").map((s) => s.id)
  // Only what the manifest accepts (schema.ts nestingIssues): a wrong placement is dropped, leaving the screen where it always was.
  const idOf = (name: string) => screenIdFor.get(slug(name))
  parsed.data.screens.slice(0, MAX_SCREENS).forEach((raw, i) => {
    const screen = screens[i]
    if (screen.presentation !== "stack") return
    const top = raw.top && idOf(raw.top)
    if (top && tabs.includes(top) && screens.filter((s) => s.top === top).length < MAX_TOP_TABS) {
      screen.top = top
      return
    }
    const named = new Set((raw.within ?? []).map(idOf))
    // Every tab that opens it gets it in its own stack too: opening it from a tab left out would jump to another tab.
    const opensIt = (tab: string) => screens.some((s) => s.id === tab && s.navigatesTo.some((n) => idOf(n) === screen.id))
    const group = raw.group && slug(raw.group)
    if (tabs.some((tab) => named.has(tab))) screen.within = tabs.filter((tab) => named.has(tab) || opensIt(tab))
    else if (group && group !== "tabs" && group !== "drawer") screen.group = group
  })
  parsed.data.screens.slice(0, MAX_SCREENS).forEach((raw, i) => {
    // Param names in the app's code, so anything else ("the service") is left out.
    const carries = [...new Set(raw.carries)].filter((name) => /^[a-z][a-zA-Z0-9]{0,30}$/.test(name)).slice(0, MAX_CARRIED)
    if (carries.length && screens[i].presentation !== "tab" && !screens[i].top) screens[i].carries = carries
    if (raw.topLabel && screens.some((s) => s.top === screens[i].id)) screens[i].topLabel = raw.topLabel
  })
  const roles = placeRoles(rawRoles, parsed.data.screens.slice(0, MAX_SCREENS).map((s) => s.roles), screens)
  placeAccount(parsed.data.screens.slice(0, MAX_SCREENS).map((s) => s.account), screens)
  const useDrawer = drawer === true && tabs.length >= 2 && tabs.length <= MAX_DRAWER_ITEMS
  // A server section the manifest would reject would block every later manifest edit, so it is left out instead.
  const apis = server && (Object.keys(server.apis).length || usesAi(server)) && !serverProblems(server).length ? { server } : {}
  return { ...rest, ...(useDrawer ? { drawer: true } : {}), appName: parsed.data.appName.trim(), screens, ...(roles ? { roles } : {}), ...(flows ? { flows } : {}), ...apis }
}

const MAX_DRAWER_ITEMS = 8
const MAX_CARRIED = 6

function parseJsonLoose(text: string): unknown {
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
  try {
    return JSON.parse(t)
  } catch {
    const start = t.indexOf("{")
    const end = t.lastIndexOf("}")
    if (start === -1 || end <= start) return null
    try {
      return JSON.parse(t.slice(start, end + 1))
    } catch {
      return null
    }
  }
}

export type PlannerReply = {
  /** What the user sees: the prose with tags removed. */
  text: string
  plan: AppPlan | null
  /** A <plan> block was present but could not be parsed. */
  planInvalid: boolean
  approved: boolean
  /** A change to already-built screens, applied directly to their code (no plan change, no rebuild). */
  edit: EditRequest | null
}

export type EditRequest = {
  /** Screen ids and/or project file paths to change. */
  targets: string[]
  instruction: string
  /** npm packages the change needs beyond the built-in ones, as "name" or "name@version". */
  packages?: string[]
}

export function parseEditTag(raw: string): EditRequest | null {
  const m = /<edit\b([^>]*)>([\s\S]*?)(?:<\/edit>|$)/i.exec(raw)
  if (!m) return null
  const attr = /targets\s*=\s*["']([^"']*)["']/i.exec(m[1])
  const targets = (attr?.[1] ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 6)
  const instruction = m[2].trim()
  return instruction ? { targets, instruction } : null
}

export function parsePlannerReply(raw: string): PlannerReply {
  const planMatch = /<plan>([\s\S]*?)(?:<\/plan>|$)/i.exec(raw)
  const plan = planMatch ? normalizePlan(parseJsonLoose(planMatch[1])) : null
  const approved = /<approve\s*\/?>/i.test(raw)
  // An edit never comes with a plan: a plan change goes through the normal build.
  const edit = plan ? null : parseEditTag(raw)
  const text = raw
    .replace(/<plan>[\s\S]*?(?:<\/plan>|$)/gi, "")
    .replace(/<edit\b[^>]*>[\s\S]*?(?:<\/edit>|$)/gi, "")
    .replace(/<approve\s*\/?>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  return { text, plan, planInvalid: !!planMatch && !plan, approved, edit }
}

export function parsePlanJson(raw: string) {
  return normalizePlan(parseJsonLoose(raw))
}

/**
 * Screen names seen so far in a partially-streamed plan JSON string --
 * shared by `TagStreamFilter` (the tagged-text fallback, below) and the
 * tool-calling path (a propose_plan call's streaming `arguments`, which is
 * the same JSON shape), so the live "Planning screens: ..." progress works
 * identically regardless of which path produced the plan.
 */
export function screenNamesInPlanJsonText(planText: string): string[] {
  const i = planText.indexOf('"screens"')
  if (i === -1) return []
  const names: string[] = []
  const re = /"name"\s*:\s*"((?:[^"\\]|\\.)*)"/g
  re.lastIndex = i
  let m: RegExpExecArray | null
  while ((m = re.exec(planText))) names.push(m[1])
  return names
}

/**
 * Splits a streamed reply into visible prose and hidden tag content as the
 * tokens arrive, so the chat never flashes a half-written tag.
 */
export class TagStreamFilter {
  private buf = ""
  /** The hidden block being read: <plan>…</plan> or <edit …>…</edit>. */
  private inside: "plan" | "edit" | null = null
  planText = ""
  editText = ""

  /** Returns the newly visible text for this chunk. */
  push(chunk: string): string {
    this.buf += chunk
    let out = ""
    for (;;) {
      if (this.inside) {
        const close = `</${this.inside}>`
        const end = this.buf.toLowerCase().indexOf(close)
        const sink = this.inside === "plan" ? "planText" : "editText"
        if (end === -1) {
          // Keep a tail that might be the start of the closing tag.
          const keep = Math.min(this.buf.length, close.length)
          this[sink] += this.buf.slice(0, this.buf.length - keep)
          this.buf = this.buf.slice(this.buf.length - keep)
          return out
        }
        this[sink] += this.buf.slice(0, end)
        this.buf = this.buf.slice(end + close.length)
        this.inside = null
        continue
      }
      const open = this.buf.search(/<plan>|<edit\b[^>]*>|<approve\s*\/?>/i)
      if (open !== -1) {
        out += this.buf.slice(0, open)
        const rest = this.buf.slice(open)
        if (/^<plan>/i.test(rest)) {
          this.inside = "plan"
          this.buf = rest.slice("<plan>".length)
        } else if (/^<edit\b/i.test(rest)) {
          const tag = /^<edit\b[^>]*>/i.exec(rest)![0]
          this.inside = "edit"
          // Keep the opening tag: its attributes say what to edit.
          this.editText += tag
          this.buf = rest.slice(tag.length)
        } else {
          this.buf = rest.replace(/^<approve\s*\/?>/i, "")
        }
        continue
      }
      // Hold back anything that could be the beginning of a tag, including
      // an <edit targets="..."> whose attributes haven't all arrived yet.
      const lt = this.buf.lastIndexOf("<")
      const tail = lt === -1 ? "" : this.buf.slice(lt)
      if (lt !== -1 && (tail.length < 10 || (/^<edit\b[^>]*$/i.test(tail) && tail.length < 400))) {
        out += this.buf.slice(0, lt)
        this.buf = tail
      } else {
        out += this.buf
        this.buf = ""
      }
      return out
    }
  }

  /** Flushes held-back text once the stream ends. */
  end(): string {
    if (this.inside) {
      this[this.inside === "plan" ? "planText" : "editText"] += this.buf
      this.buf = ""
      return ""
    }
    const out = this.buf.replace(/<approve\s*\/?>/gi, "").replace(/<edit\b[^>]*$/i, "")
    this.buf = ""
    return out
  }

  get insidePlan() {
    return this.inside === "plan"
  }

  /** Screen names seen so far in the partially streamed plan JSON. */
  screenNamesSoFar(): string[] {
    return screenNamesInPlanJsonText(this.planText)
  }
}

/**
 * `JSON.stringify` serializes object keys in insertion order, but a plan
 * read back from Postgres jsonb (messages.plan, projects.preview_screens)
 * comes back with keys reordered by jsonb's own storage rule (shorter keys
 * first, alphabetical among same-length keys) -- not the order anything
 * in this file inserted them in. Hashing a plan straight out of the
 * database therefore produced a different hash than the same plan content
 * computed in-memory, which made every build hash mismatch (and so rebuild
 * everything) the first time this ran after a project's stored plan had
 * round-tripped through the database. Sorting keys recursively before
 * stringifying makes the hash depend only on content, never on wherever
 * the object last happened to pass through.
 */
function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`
  if (v && typeof v === "object") {
    const keys = Object.keys(v as Record<string, unknown>).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`
  }
  return JSON.stringify(v)
}

const hash = (v: unknown) => createHash("sha1").update(stableStringify(v)).digest("hex").slice(0, 16)

/** Bump when the screen contract changes, so screens made under the old one are rebuilt. */
const SCREEN_CONTRACT = "expo-sdk58-v1"

/** A screen is rebuilt when its spec, the design direction or the data contract changes. */
// What each part of the app is built from. Kept as narrow as possible, so a
// plan tweak rebuilds only what it really affects (editing one screen's spec
// rebuilds that screen, not the whole app).

/** A screen is rebuilt when its own spec, the design direction or the shell it uses changes. */
export function screenSpecHash(plan: AppPlan, screen: PlanScreen, shell = "") {
  return hash({ s: screen, d: plan.design, shell, c: SCREEN_CONTRACT })
}

/** The shell (layouts + components) depends on the design and the tab/modal structure only. */
export const shellHash = (plan: AppPlan) =>
  hash({
    d: plan.design,
    s: plan.screens.filter((s) => s.presentation !== "stack").map((s) => [s.id, s.presentation, s.presentation === "tab" ? s.name : ""]),
    c: SCREEN_CONTRACT,
  })

/** The app's shared components depend on the design direction only, not on the navigation. */
export const componentsHash = (plan: AppPlan) => hash({ d: plan.design, c: SCREEN_CONTRACT })

/**
 * What a screen's code actually depends on: its own spec, the shared
 * components (so the design), and the routes it opens. Adding a tab or a
 * modal elsewhere in the app doesn't touch it, so it isn't rebuilt.
 */
export function screenBuildHash(plan: AppPlan, screen: PlanScreen) {
  const byId = new Map(plan.screens.map((s) => [s.id, s]))
  const routes = [screen.id, ...screen.navigatesTo].map((id) => [id, byId.get(id)?.presentation ?? null])
  // Where a screen sits doesn't change its code (its address is "/<id>" anywhere); under a drawer's header a main screen drops its own big title,
  // and so does every top tab, the main destination's own included (top stays in the spec for that), while a top tab's label is the layout's alone.
  // Nor does being the account screen count: an app planned before plans named one isn't rebuilt for it (generation rebuilds it when sign-in is new).
  const { within: _within, group: _group, topLabel: _topLabel, account: _account, ...spec } = screen
  const underDrawer = screen.presentation === "tab" && plan.drawer ? true : undefined
  const hasTopTabs = plan.screens.some((s) => s.top === screen.id) ? true : undefined
  return hash({ s: spec, comp: componentsHash(plan), routes, c: SCREEN_CONTRACT, underDrawer, hasTopTabs })
}

/** The theme package depends on the design direction only (renaming the app keeps it). */
export const themeHash = (plan: AppPlan) => hash({ d: plan.design })

/**
 * The data model is redone only when features or the set of screens change.
 * Even then existing collections are kept (see buildFoundation).
 */
export const dataHash = (plan: AppPlan) =>
  hash({
    f: plan.coreFeatures,
    s: plan.screens.map((s) => s.id).sort(),
    ...(plan.together?.length ? { t: plan.together } : {}),
    ...(plan.roles?.length ? { r: plan.roles } : {}),
  })

export function parseFoundationJson(raw: string): { themes?: unknown; motion?: unknown; data?: unknown } | null {
  const v = parseJsonLoose(raw)
  return v && typeof v === "object" ? (v as { themes?: unknown; motion?: unknown; data?: unknown }) : null
}

/** Pulls one source file out of a model reply (drops prose and Markdown fences). */
export function extractCode(raw: string): string {
  const t = raw.trim()
  const fenced = /```(?:tsx|typescript|ts|jsx|javascript|js)?[ \t]*\r?\n([\s\S]*?)(?:```|$)/.exec(t)
  const code = fenced ? fenced[1] : t
  return code.trim() + "\n"
}

/** Parses <file path="...">...</file> blocks from a model reply. */
export function parseFiles(raw: string): Record<string, string> {
  const files: Record<string, string> = {}
  const re = /<file\s+path=["']([^"']+)["']\s*>([\s\S]*?)<\/file>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw))) {
    const path = m[1].trim().replace(/^\.?\//, "")
    if (!/^[\w@()[\]./-]+$/.test(path) || path.includes("..")) continue
    files[path] = extractCode(m[2])
  }
  return files
}
