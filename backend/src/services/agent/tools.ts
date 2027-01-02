// Real tool-calling for the planner, planFixer and foundation agents --
// the plan-building side, as opposed to lib/verify/tools.ts's file-mutation
// tools for the coder/router/shell/fixer. Same inert-accumulator pattern
// (see that file's header comment): execute() only records the call, never
// acts on it.

import { z } from "zod"
import { tool } from "@openai/agents"

import { record, type ToolCallLog } from "@/lib/verify/tools"
import { ELEVATION_LEVELS, LAYOUT_ARCHETYPE_IDS } from "@app/shared/agent/design"
import { DESIGN_PRESETS, getDesignPreset } from "@app/shared/agent/design-presets"
import { FONT_PAIRING_IDS } from "@app/shared/app-project/fonts"
import { MAX_PACKAGES, MAX_PLAN_APIS, normalizePlan, type EditRequest } from "./protocol"
import type { AppPlan } from "@app/shared/agent/types"

/**
 * The shape advertised to the model for a plan. This mirrors `planSchema`
 * (protocol.ts) field-for-field, but without its `.catch()`/`.transform()`
 * leniency: the SDK converts a tool's `parameters` to a JSON Schema sent to
 * the model, and transforms aren't representable in JSON Schema ("Transforms
 * cannot be represented in JSON Schema" -- confirmed by trying to reuse
 * `planSchema` directly here, which the SDK rejected at tool-definition time).
 * The actual lenient validation still lives only in `planSchema`/
 * `normalizePlan` -- this schema only declares the contract; every tool call
 * is re-validated through `normalizePlan` below, exactly like the tagged
 * `<plan>` block's raw JSON is today.
 */
const planInputSchema = z.object({
  appName: z.string().min(1).max(60),
  summary: z.string().optional(),
  targetUsers: z.string().optional(),
  coreFeatures: z.array(z.string()).optional(),
  design: z
    .object({
      style: z.string().optional(),
      primaryColor: z.string().optional(),
      accentColor: z.string().optional(),
      backgroundColor: z.string().optional(),
      surfaceColor: z.string().optional(),
      textColor: z.string().optional(),
      cornerRadius: z.enum(["sharp", "soft", "round"]).optional(),
      typography: z.string().optional(),
      fontPairing: z.enum(FONT_PAIRING_IDS).optional(),
      signature: z.string().optional(),
      imagery: z.string().optional(),
      elevation: z.enum(ELEVATION_LEVELS).optional(),
    })
    .optional(),
  navigation: z.string().optional(),
  drawer: z.boolean().optional(),
  screens: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1).max(60),
        purpose: z.string().optional(),
        keyElements: z.array(z.string()).optional(),
        navigatesTo: z.array(z.string()).optional(),
        presentation: z.enum(["tab", "stack", "modal"]).optional(),
        icon: z.string().optional(),
        layout: z.enum(LAYOUT_ARCHETYPE_IDS).optional(),
        within: z.array(z.string()).optional(),
        group: z.string().optional(),
        top: z.string().optional(),
        topLabel: z.string().optional(),
        carries: z.array(z.string()).optional(),
        roles: z.array(z.string()).optional(),
        account: z.boolean().optional(),
      })
    )
    .min(1),
  packages: z.array(z.string()).max(MAX_PACKAGES).optional().describe(`npm packages the app needs beyond the built-in ones, as "name" or "name@1.2.3". Only when the person asked for one or no built-in does the job.`),
  apis: z.array(z.string()).max(MAX_PLAN_APIS).optional().describe("The public, keyless API and live feed (wss://) URLs the app reads, exactly as the person gave them or agreed to. Never one they weren't asked about."),
  together: z.array(z.string()).max(6).optional().describe(`What people with their own accounts see each other do while they are watching, one sentence each, naming who does it and who sees it: "The customer sees the courier's position move". Leave it out when there is nothing like that.`),
  roles: z
    .array(z.object({ id: z.string(), label: z.string(), does: z.string(), join: z.enum(["self", "given"]), grantedBy: z.array(z.string()).optional() }))
    .optional()
    .describe("The kinds of people in the app who see or do what its ordinary users can't (see Roles). Leave it out when everyone is the same."),
  currency: z.string().optional().describe('The ISO code of the currency every amount in the app is in ("INR"). Set it whenever the app shows money; leave it out for an app with none, or with several (a converter).'),
  flows: z
    .array(
      z.object({
        name: z.string(),
        steps: z
          .array(
            z.object({
              open: z.string().optional(),
              press: z.string().optional(),
              enter: z.string().optional(),
              field: z.string().optional(),
              on: z.string().optional(),
              expect: z.enum(["saved", "screen"]).optional(),
            })
          )
          .describe(`Each step is exactly one of: {"open": screenId}, {"press": controlId, "on": screenId}, {"enter": text, "field": fieldId, "on": screenId}, {"expect": "saved"}, {"expect": "saved", "field": fieldId} or {"expect": "screen"}.`),
      })
    )
    .optional()
    .describe("2-4 things a person does with the app, step by step, played in the preview after the build to prove the core features work."),
  // A JSON string: the SDK can't turn a free-form object nested in the plan into a tool schema. normalizePlan decodes it.
  server: z.string().optional().describe(`Only when the app calls an API that needs a key or has AI features: the "server" object ({ "secrets", "apis", "ai" }, see "APIs that need a key" and "AI features") as a JSON string.`),
})

/** Reused by both the planner (propose a plan) and the planFixer (submit a corrected plan). */
export const proposePlanParams = z.object({ plan: planInputSchema })
export const proposePlanTool = tool({
  name: "propose_plan",
  description: "Propose or revise the app's plan: name, screens, design direction, data model summary.",
  parameters: proposePlanParams,
  execute: record("propose_plan"),
})

export const submitFixParams = z.object({ plan: planInputSchema })
export const submitFixTool = tool({
  name: "submit_fix",
  description: "Submit the corrected app plan, same shape as propose_plan, fixing whatever was malformed.",
  parameters: submitFixParams,
  execute: record("submit_fix"),
})

export const requestEditParams = z.object({
  targets: z.array(z.string()).describe("Screen ids and/or file paths to change."),
  instruction: z.string(),
  packages: z.array(z.string()).max(MAX_PACKAGES).optional().describe(`npm packages the change needs beyond the built-in ones, as "name" or "name@1.2.3".`),
})
export const requestEditTool = tool({
  name: "request_edit",
  description: "Apply a change to screens or components that already exist, without changing the plan or rebuilding the app.",
  parameters: requestEditParams,
  execute: record("request_edit"),
})

export const approveBuildParams = z.object({})
export const approveBuildTool = tool({
  name: "approve_build",
  description: "Call this when the user has clearly approved the current plan and building should start.",
  parameters: approveBuildParams,
  execute: record("approve_build"),
})

export const pickDesignParams = z.object({
  preset: z.enum(DESIGN_PRESETS.map((p) => p.id) as [string, ...string[]]),
})
export const pickDesignTool = tool({
  name: "pick_design",
  description: "Choose the one design preset whose look best suits the app being described.",
  parameters: pickDesignParams,
  execute: record("pick_design"),
})

/** The preset the picker chose, or null when it called nothing or named an unknown id. */
export function toolCallsToDesignPreset(log: ToolCallLog) {
  const call = log.find((c) => c.name === "pick_design")
  const parsed = call ? pickDesignParams.safeParse(call.args) : null
  return parsed?.success ? getDesignPreset(parsed.data.preset) ?? null : null
}

/** The planner's full tool set. */
export const PLANNER_TOOLS = [proposePlanTool, requestEditTool, approveBuildTool]

export function toolCallsToPlannerReply(log: ToolCallLog): { plan: AppPlan | null; planInvalid: boolean; approved: boolean; edit: EditRequest | null } {
  const planCall = log.find((c) => c.name === "propose_plan")
  const editCall = log.find((c) => c.name === "request_edit")
  const approveCall = log.find((c) => c.name === "approve_build")
  if (planCall) {
    const plan = normalizePlan((planCall.args as { plan: unknown }).plan)
    return { plan, planInvalid: !plan, approved: !!approveCall, edit: null }
  }
  if (editCall) {
    const a = editCall.args as EditRequest
    return { plan: null, planInvalid: false, approved: !!approveCall, edit: { targets: a.targets, instruction: a.instruction, packages: a.packages } }
  }
  return { plan: null, planInvalid: false, approved: !!approveCall, edit: null }
}

/**
 * The planner occasionally writes the plan as JSON in its prose instead of
 * calling propose_plan, which would leave the user with a wall of JSON and
 * nothing to approve. Pulls that object out: `plan` is set when it's already
 * valid, otherwise `raw` goes to the plan fixer. `prose` is the text without it.
 */
export function planInProse(text: string): { plan: AppPlan | null; raw: unknown; prose: string } | null {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  const json = text.slice(start, end + 1)
  if (!/"screens"\s*:\s*\[/.test(json)) return null
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  const unwrapped = raw && typeof raw === "object" && "plan" in raw ? (raw as { plan: unknown }).plan : raw
  return { plan: normalizePlan(unwrapped), raw: unwrapped, prose: (text.slice(0, start) + text.slice(end + 1)).trim() }
}

export function toolCallsToFixedPlan(log: ToolCallLog): AppPlan | null {
  const call = log.find((c) => c.name === "submit_fix")
  if (!call) return null
  return normalizePlan((call.args as { plan: unknown }).plan)
}

/**
 * The foundation step's reply is already "ONLY a JSON object, no prose" --
 * the easiest conversion in this plan. `themes`/`motion`/`data` stay
 * `z.unknown()` deliberately: the existing normalizers (normalizeThemes,
 * asMotionLevel, normalizeDataModel) already accept and sanitize raw,
 * possibly-imperfect input with fallbacks, so a stricter tool schema here
 * would only reject output the current loose-JSON path already tolerates.
 */
export const setFoundationParams = z.object({ themes: z.unknown().optional(), motion: z.unknown().optional(), data: z.unknown().optional() })
export const setFoundationTool = tool({
  name: "set_foundation",
  description: "Set the app's theme package, motion level and data model. Reply with ONLY this call.",
  parameters: setFoundationParams,
  execute: record("set_foundation"),
})

/**
 * The foundation fields are z.unknown(), so the model sometimes sends an object as a JSON string, and sometimes
 * with a stray closing brace after it. Left as a string it normalizes to nothing: an app with no data model,
 * silently. So a string is parsed, keeping the valid JSON before any trailing characters.
 */
function parseJsonField(v: unknown): unknown {
  if (typeof v !== "string") return v
  try {
    return JSON.parse(v)
  } catch (e) {
    const end = /after JSON at position (\d+)/.exec(e instanceof Error ? e.message : "")?.[1]
    if (end) {
      try {
        return JSON.parse(v.slice(0, Number(end)))
      } catch {
        return v
      }
    }
    return v
  }
}

export function toolCallsToFoundation(log: ToolCallLog): { themes?: unknown; motion?: unknown; data?: unknown } | null {
  const call = log.find((c) => c.name === "set_foundation")
  if (!call) return null
  const args = call.args as { themes?: unknown; motion?: unknown; data?: unknown }
  return { themes: parseJsonField(args.themes), motion: args.motion, data: parseJsonField(args.data) }
}
