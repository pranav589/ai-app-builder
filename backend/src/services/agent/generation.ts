import { backendFeatures } from "@app/shared/app-backend/providers"
import { eq } from "drizzle-orm"

import { db, messages } from "@/db"
import { readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import { settleLive, withLiveMembers } from "@app/shared/app-runtime/live-rule"
import type { DataCollection } from "@app/shared/app-runtime/data-model-types"
import { rolesById, rolesNamed } from "@app/shared/app-runtime/roles"
import { settleRooms } from "@app/shared/app-runtime/room-rule"
import { emptyDataModel, normalizeDataModel, seedsOf, withSeeds, type DataModel } from "@app/shared/app-runtime/data-model"
import { blankImageDescriptions } from "@app/shared/app-runtime/image-fields"
import { asMotionLevel, baseThemeFromPlan, fallbackThemes, normalizeThemes, type AppTheme, type MotionLevel, type ThemePackage } from "@app/shared/app-runtime/theme"
import { autoImport, checkFile, projectExports, type ProjectFiles } from "@app/shared/app-project/project"
import { planPlacement, screenFile } from "@app/shared/manifest/routes"
import { undefinedNames } from "@/lib/app-project/analyze"
import { applyHunks } from "@/lib/app-project/patch"
import { ICONS } from "@app/shared/app-project/icons"
import { platformFiles } from "@/lib/app-project/templates"
import { describeExistingDataLayer, missingDataLayer, upgradedHooks } from "@/lib/app-project/data-layer"
import { settingsUpdate } from "@/lib/app-project/settings-layer"
import { designStyleSource, STYLE_PATH } from "@/lib/app-project/design-style"
import { PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import { backendClientFiles } from "@/lib/app-backend/client-config"
import { appClientFor } from "@/lib/app-backend/clients"
import { withDependencies } from "@/lib/app-project/api-client"
import { compileManifest } from "@app/shared/manifest/compile"
import { syncManifest } from "@app/shared/manifest/migrate"
import { withFittedNotify } from "@app/shared/manifest/push"
import { TAB_BAR_PATH } from "@app/shared/manifest/tab-bar"
import { screenCoderAdapter } from "@/lib/verify/coder"
import { polishDesign } from "./design-polish"
import { playFlows, repairFlows } from "./flow-check"
import { flowControls, isPlannedFlow } from "@app/shared/agent/flows"
import { flowControlsGate } from "@/lib/verify/gates/flow-controls"
import { MAX_REPAIRS, runChange, type ModelAdapter } from "@/lib/verify/run"
import { verifiedNewScreenPrompt } from "@/lib/verify/prompts"
import { exemplarFor } from "./exemplars"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { toolCallsToFileMap, type ToolCallLog } from "@/lib/verify/tools"
import { commitSnapshot } from "@/lib/versions/store"
import { getAgents, heartbeat, runWithTools } from "./agents"
import { hasSignIn } from "./sign-in"
import { regenOutcome, screenSideFiles, storedSideFiles, withAccountFeaturesIfSignIn } from "./generation-guard"
import { addRequestedPackages } from "./add-packages"
import { latestPlan, loadProject, saveDoc, saveMessage, saveScreens, setPhase, userMessagesText } from "./history"
import { gatewayFailedIds } from "./retry-screens"
import { fillSeedImages } from "./seed-images"
import {
  fixPrompt,
  foundationPrompt,
  type FoundationPart,
  routeContracts,
  shellPrompt,
} from "./prompts"
import {
  componentsHash,
  dataHash,
  screenBuildHash,
  screenSpecHash,
  shellHash,
  themeHash,
} from "./protocol"
import { toolCallsToFoundation } from "./tools"
import type { LiveRun } from "./registry"
import { sampleClock, seedsToUtc } from "./time-zone"
import type { AppPlan, BuildProgress, GeneratedScreen } from "@app/shared/agent/types"
import { emitAttempts, verifyDebugFail } from "./verify-glue"
import { apiSamplesFor, urlsIn } from "../api-probe/sample"
import { accountActionsGate } from "@/lib/verify/gates/account-actions"
import { agreedApisGate } from "@/lib/verify/gates/agreed-apis"
import { layoutViolations } from "@/lib/verify/gates/layout"
import { logTiming } from "../timing"
import { settleScreen, waiveRun, withUsageContext } from "../usage/context"
import { noteSpan, outsideTrace, traceSpan, traceSync, traceTurn } from "../tracing/context"
import { traceGate } from "../tracing/gate"
import { silentRun } from "./run-store"
import { adoptPrebuildUsage, foundationKey, hasPrebuild, keepPrebuild, takePrebuild } from "./prebuild"

// ---------------------------------------------------------------- foundation

/** One foundation call; never throws (a broken AI answer means the caller uses its fallback). */
async function foundationCall(run: LiveRun, plan: AppPlan, part: FoundationPart, designDoc: string | null, existing?: DataModel, missed?: string) {
  const { foundation } = getAgents()
  const hb = heartbeat(run, () => "Creating the theme package and app data")
  try {
    const base = fallbackThemes(plan)[0]
    const { toolCalls } = await withUsageContext({ step: `foundation:${part}` }, () => traceSpan("step", `foundation ${part}`, () => runWithTools(foundation, foundationPrompt(plan, base, sampleClock(run.timeZone), part, existing, designDoc, missed))))
    return toolCallsToFoundation(toolCalls)
  } catch (e) {
    console.warn(`foundation (${part}) generation failed, using fallbacks`, e instanceof Error ? e.message : e)
    return null
  } finally {
    hb.stop()
  }
}

const isLive = (data: DataModel) => data.collections.some((c) => c.live || c.room)
const NOTHING_LIVE = `Your last answer had no usable "live" or "room" on any collection, so nobody would see what the others do. A rule is dropped when the other people can't read the collection: check "access" too.`
const ROLES_UNUSED = (roles: string[]) => `Your last answer had no access rule or "notify" that names ${roles.map((r) => `"${r}"`).join(" or ")}, so ${roles.length > 1 ? "those roles" : "that role"} could do nothing more than anyone else. Give the collections ${roles.length > 1 ? "they work" : "it works"} with a { "role": ... } rule.`

/** What the plan promised that the data model doesn't do, each as a note for asking again. */
function unmetPromises(plan: AppPlan, data: DataModel): string[] {
  const named = new Set(data.collections.flatMap(rolesNamed))
  const idle = hasSignIn(plan.screens) ? (plan.roles ?? []).map((r) => r.id).filter((role) => !named.has(role)) : []
  return [...(plan.together?.length && !isLive(data) ? [NOTHING_LIVE] : []), ...(idle.length ? [ROLES_UNUSED(idle)] : [])]
}

const hasCollections = (data: unknown) => Array.isArray((data as { collections?: unknown } | null | undefined)?.collections)

/**
 * The data schema and motion level the screens are built on (kept when still
 * current), and `seeded`: the same model once a second call has written the
 * full seed records. Screens only need the schema to start writing, so they
 * don't wait for the seeds. Never fails: a broken schema answer falls back to
 * an empty data model, a broken seeds answer to the one example record each. A
 * fallback is stored without a hash, so the next build asks again instead of
 * keeping it (a gateway outage or an empty AI wallet must not stick).
 */
export async function buildData(run: LiveRun, plan: AppPlan, doc: AppDoc, designDoc: string | null): Promise<{ data: DataModel; motion?: MotionLevel; seeded: Promise<DataModel> }> {
  const dHash = dataHash(plan)
  let data: DataModel
  let motion: MotionLevel | undefined
  if (doc.data?.hash === dHash) {
    data = doc.data
  } else {
    const ask = (missed?: string) => foundationCall(run, plan, "schema", designDoc, doc.data, missed)
    let parsed = await ask()
    // JSON that doesn't parse comes back as a string. Taken as a model with no collections, it left every screen on made-up records of its own.
    if (parsed && !hasCollections(parsed.data)) {
      console.warn("foundation (schema) came back without a data model, asking again")
      parsed = await ask()
    }
    const usable = hasCollections(parsed?.data)
    const hash = usable ? dHash : ""
    const modelOf = (raw: unknown) => {
      const model = withAccountFeaturesIfSignIn(plan, normalizeDataModel({ ...(raw as object), roles: rolesById(plan.roles) }, hash))
      return seedsToUtc({ ...model, collections: withLiveMembers(model.collections) }, run.timeZone)
    }
    let fresh = usable ? modelOf(parsed?.data) : emptyDataModel(hash)
    // Without this a parcel tracker kept each parcel to one person, and its screen moved the courier with a timer.
    const unmet = usable ? unmetPromises(plan, fresh) : []
    if (unmet.length) {
      console.warn(`foundation (schema) left out what the plan promised, asking again: ${unmet.join(" ")}`)
      const again = await ask(unmet.join("\n"))
      if (hasCollections(again?.data)) {
        const second = modelOf(again?.data)
        if (unmetPromises(plan, second).length < unmet.length) [fresh, parsed] = [second, again]
      }
    }
    data = doc.data ? mergeDataModels(doc.data, fresh, hash) : fresh
    motion = parsed?.motion ? asMotionLevel(parsed.motion) : undefined
  }
  // Collections still on a single example record (just written, or left so
  // by a build that stopped before its seeds landed) get their full seed data.
  const thin = data.collections.filter((c) => c.seed.length <= 1)
  const schema = data
  const seeded = thin.length ? foundationCall(run, plan, "seeds", designDoc, { ...schema, collections: thin }).then((r) => seedsToUtc(withSeeds(schema, r?.data), run.timeZone, [...seedsOf(r?.data).keys()])) : Promise.resolve(schema)
  // Screens start from the schema's example records, where an image description would show as a broken photo.
  return { data: blankImageDescriptions(data), motion, seeded }
}

/**
 * The theme package. Kept when the design is unchanged (a plan tweak that
 * doesn't touch the design keeps the creator's chosen theme). Never fails:
 * falls back to themes derived from the plan, without a hash (see buildData).
 */
export async function buildThemes(run: LiveRun, plan: AppPlan, doc: AppDoc, designDoc: string | null): Promise<ThemePackage> {
  const tHash = themeHash(plan)
  if (doc.themes?.hash === tHash && doc.themes.themes.length) return doc.themes
  const parsed = await foundationCall(run, plan, "themes", designDoc)
  const list = parsed?.themes ? normalizeThemes(parsed.themes, plan) : fallbackThemes(plan)
  const keep = doc.themes?.activeId
  return { themes: list, activeId: list.some((t) => t.id === keep) ? keep! : list[0].id, hash: parsed?.themes ? tHash : "", motion: parsed?.motion ? asMotionLevel(parsed.motion) : undefined }
}

/**
 * Keeps every collection the built screens already use (same name, fields
 * and seed), adding only what the new model brings, so a plan change never
 * pulls the data out from under existing screens.
 */
function mergeDataModels(old: DataModel, next: DataModel, hash: string): DataModel {
  const names = new Set(old.collections.map((c) => c.name))
  // The new plan may want other people's changes, or the people themselves, to show in what is already there.
  const live = new Set(next.collections.flatMap((c) => (c.live ? [c.name] : [])))
  const room = new Map(next.collections.flatMap((c) => (c.room ? [[c.name, c.room] as const] : [])))
  // A role the plan brings changes who may do what in what is already there.
  const ruled = new Map(next.collections.filter((c) => rolesNamed(c).length).map((c) => [c.name, c]))
  const withRoles = (c: DataCollection): DataCollection => {
    const n = ruled.get(c.name)
    return n ? { ...c, access: n.access, ...(n.notify ? { notify: n.notify } : {}) } : c
  }
  const roles = old.roles || next.roles ? { ...old.roles, ...next.roles } : undefined
  return {
    ...(roles ? { roles } : {}),
    collections: [...settleRooms(settleLive(old.collections.map(withRoles).map((c) => ({ ...c, ...(live.has(c.name) ? { live: true as const } : {}), ...(room.has(c.name) ? { room: room.get(c.name) } : {}) })))), ...next.collections.filter((c) => !names.has(c.name))],
    settings: { ...next.settings, ...old.settings },
    user: old.user,
    hash,
  }
}

// ---------------------------------------------------------------- code checks

const MAX_FIXES = 2

/**
 * Everything that would stop a file from running: syntax, imports, missing
 * default export, hard-coded colors, and any name used but never defined.
 * Missing imports that can be inferred (well-known APIs, the project's own
 * components) are added first, with no AI round trip.
 */
function inspectFile(path: string, code: string, files: ProjectFiles, packages?: Record<string, string>): { code: string; problems: string[] } {
  const exports = projectExports(files)
  // Removed from React Native but still in the preview's, so only a phone would show it (policy.ts, removed_api).
  const fixed = autoImport(code.replace(/\babsoluteFillObject\b/g, "absoluteFill"), exports)
  const problems = checkFile(path, fixed, files, { packages })
  if (path.startsWith("components/")) problems.push(...layoutViolations(path, fixed).filter((v) => v.code === "layout_hard_glow").map((v) => v.message))
  if (!problems.some((p) => p.startsWith("Syntax error"))) {
    const missing = undefinedNames(path, fixed)
    if (missing.length) {
      const available = Object.entries(exports)
        .map(([n, e]) => `${n} (${e.isDefault ? "default export of" : "from"} "${e.module}")`)
        .join(", ")
        .slice(0, 2000)
      problems.push(
        `These names are used but never defined or imported, so the app would crash: ${missing.join(", ")}. Import each from where it is defined, define it in this file, or replace it with something that exists. The project's own components and modules are: ${available || "none"}.`
      )
    }
  }
  return { code: fixed, problems }
}

/**
 * Checks a file and asks the model to repair it until it passes (or the
 * attempts run out). `reported` adds problems seen at runtime, which always
 * get at least one repair attempt. `extra` adds a check that inspectFile
 * can't do (the type checker), run on the first version and on every fix.
 * Returns the best version and what is still wrong.
 */
async function checkAndFix(
  run: LiveRun,
  path: string,
  code: string,
  files: ProjectFiles,
  label: string,
  reported: string[] = [],
  extra?: (code: string) => Promise<string[]>,
  packages?: Record<string, string>
): Promise<{ code: string; problems: string[] }> {
  return traceSpan("step", `check ${label}`, async (span) => {
    const { fixer } = getAgents()
    const inspect = async (candidate: string) => {
      const r = inspectFile(path, candidate, files, packages)
      return { code: r.code, problems: [...r.problems, ...(extra ? await extra(r.code) : [])] }
    }
    let { code: current, problems } = await inspect(code)
    problems = [...reported, ...problems]
    // Only problems that stop the app from running are worth a (slow) rewrite.
    // Style warnings ride along in the same request when there is one.
    for (let attempt = 0; attempt < MAX_FIXES && blocking(problems).length; attempt++) {
      run.emit({ type: "status", text: `Fixing ${label}` })
      const hb = heartbeat(run, () => `Fixing ${label}`)
      // First a small patch (seconds); the last attempt asks for the whole file.
      const whole = attempt === MAX_FIXES - 1
      console.warn(`[fix] ${path} attempt ${attempt + 1} (${whole ? "whole file" : "patch"}):`, blocking(problems))
      try {
        const { toolCalls } = await withUsageContext({ step: "shell-fix", repair: true }, () => runWithTools(fixer, fixPrompt(path, current, problems, whole ? "file" : "patch")))
        let candidate: string | null = null
        const matchesPath = (p: string) => p === path || p.endsWith(path.split("/").pop()!)
        for (const call of toolCalls) {
          if (call.name === "write_file" && matchesPath((call.args as { path: string }).path)) candidate = (call.args as { content: string }).content
          else if (call.name === "edit_file" && matchesPath((call.args as { path: string }).path)) {
            const applied = applyHunks(candidate ?? current, (call.args as { hunks: { search: string; replace: string }[] }).hunks)
            if (!applied.failed.length) candidate = applied.code
          }
        }
        if (candidate === null) continue
        const next = await inspect(candidate)
        // Keep the fix only if it is no worse. A runtime report counts as fixed once the model has rewritten the file.
        if (next.problems.length <= problems.length) {
          current = next.code
          problems = next.problems
        }
      } catch (e) {
        console.warn("fix attempt failed", path, e instanceof Error ? e.message : e)
      } finally {
        hb.stop()
      }
    }
    span.set({ output: { problems }, ...(blocking(problems).length && { status: "error", error: "Still broken after its fixes." }) })
    return { code: current, problems }
  })
}

/** Only syntax and import problems stop a file from running; style warnings don't. */
const blocking = (problems: string[]) => problems.filter((p) => !p.startsWith("Found "))

// ---------------------------------------------------------------- app shell

// The layouts are compiled from the manifest (compileManifest), so the AI's shell is only the app's own components.
const SHELL_PATH = /^components\/[\w-]+\.tsx?$/
// The app's own tab bar is not the shell's: a new design rewrites the shared components, and the bar the person asked for stays.
const isShellFile = (path: string) => SHELL_PATH.test(path) && path !== TAB_BAR_PATH

/** The app's own shared components, written by the AI; files are checked in parallel. */
async function buildShell(
  run: LiveRun,
  plan: AppPlan,
  theme: AppTheme,
  platform: ProjectFiles,
  plannedPaths: string[],
  designDoc: string | null,
  packages: Record<string, string> | undefined
): Promise<ProjectFiles> {
  const { shell } = getAgents()
  const hb = heartbeat(run, () => "Setting up components")
  let toolCalls: ToolCallLog = []
  try {
    ;({ toolCalls } = await withUsageContext({ step: "shell" }, () => traceSpan("step", "shell", () => runWithTools(shell, shellPrompt(plan, theme, designDoc, packages)))))
  } catch (e) {
    console.warn("shell generation failed", e instanceof Error ? e.message : e)
  } finally {
    hb.stop()
  }
  const generated = Object.fromEntries(Object.entries(toolCallsToFileMap(toolCalls)).filter(([p]) => isShellFile(p)))
  // Screens don't exist yet, but components may reference their files.
  const placeholders = Object.fromEntries(plannedPaths.map((p) => [p, ""]))
  const all: ProjectFiles = { ...platform, ...placeholders, ...generated }
  // Each file is checked (and repaired if needed) independently, so in parallel.
  const checked = await Promise.all(
    Object.entries(generated).map(async ([path, code]) => {
      const r = await checkAndFix(run, path, code, all, path.replace(/^components\//, ""), [], undefined, packages)
      if (blocking(r.problems).length) {
        console.warn("dropping shell file", path, r.problems)
        return null
      }
      return [path, r.code] as const
    })
  )
  return Object.fromEntries(checked.filter((x): x is readonly [string, string] => !!x))
}

/**
 * Type-checks newly written shared components against the real data model, which doesn't exist yet while the shell
 * is written. Screens pass the type and render gates; components only get inspectFile, so a bad one (Postmark's
 * `t.shadow.sm`, when shadows live in useTokens()) crashed every screen that used it. Fixed like any shell file, or
 * dropped, as buildShell does, so no screen is built on it.
 */
export async function typecheckComponents(run: LiveRun, projectKey: string, shell: ProjectFiles, files: ProjectFiles, packages?: Record<string, string>): Promise<ProjectFiles> {
  return traceSpan("step", "check components", async () => {
    const paths = Object.keys(shell).filter((p) => p.startsWith("components/") && /\.tsx?$/.test(p))
    if (!paths.length) return shell
    const errorsIn = (r: Awaited<ReturnType<typeof typecheckGate>>, path: string) =>
      r.diagnostics.filter((d) => d.severity === "error" && d.file === path).map((d) => `Type error at line ${d.line} (${d.code}): ${d.message}`)
    const first = await traceGate("tsc", paths, () => typecheckGate({ files, packages }, paths, projectKey))
    const out = { ...shell }
    for (const path of paths) {
      if (!errorsIn(first, path).length) continue
      const recheck = async (code: string) => errorsIn(await traceGate("tsc", [path], () => typecheckGate({ files: { ...files, [path]: code }, packages }, [path], projectKey)), path)
      const r = await checkAndFix(run, path, shell[path], files, path.replace(/^components\//, ""), [], recheck, packages)
      if (blocking(r.problems).length) {
        console.warn("dropping shell component", path, r.problems)
        delete out[path]
      } else out[path] = r.code
    }
    return out
  })
}

// ---------------------------------------------------------------- screen generation

const STYLE_REF_LIMIT = 12_000

/** Screens built at the same time after the first one (AI_SCREEN_CONCURRENCY to change). */
/** How long to let a gateway outage clear before the end-of-build second try at the screens it dropped. */
const GATEWAY_RECOVERY_MS = 20_000
const SCREEN_CONCURRENCY =Math.max(1, Math.min(6, Number(process.env.AI_SCREEN_CONCURRENCY) || 3))

/** The shell for `plan` on top of what the app already has. Designed against the plan's own palette, which is what the theme package's first theme is anyway. */
function shellFor(run: LiveRun, plan: AppPlan, doc: AppDoc, designDoc: string | null) {
  const designTheme = baseThemeFromPlan(plan)
  return buildShell(
    run,
    plan,
    designTheme,
    // Only the file paths matter for checking the shell's imports.
    { ...platformFiles(plan, { themes: [designTheme], activeId: designTheme.id, hash: "" }, doc.data ?? emptyDataModel()), ...PLATFORM_KIT_FILES },
    plan.screens.map((s) => screenFile(planPlacement(plan), s.id)),
    designDoc,
    doc.packages
  )
}

/** A new app's whole foundation, its three parts started at once. */
function startFoundation(run: LiveRun, plan: AppPlan, doc: AppDoc, designDoc: string | null) {
  return { themes: buildThemes(run, plan, doc, designDoc), data: buildData(run, plan, doc, designDoc), shell: shellFor(run, plan, doc, designDoc) }
}
export type Foundation = ReturnType<typeof startFoundation>

/** Nothing built yet: no data model, shell or screen code to keep or merge with, so the foundation depends only on the plan. */
const isNewApp = (doc: AppDoc) => !doc.data && !doc.shellHash && !doc.screens.some((s) => s.code)

/**
 * Starts a new app's foundation while its plan card waits for approval (prebuild.ts). Approving the same plan then
 * starts from it instead of from nothing: about 10-30 s of every first build. Does nothing for an app that already
 * has a foundation, or when this plan's is already under way.
 */
/** `timeZone` is the planning run's: the seeds' sample times are written in it. */
export async function prebuildFoundation(projectId: string, timeZone: string | undefined): Promise<void> {
  const [plan, project] = await Promise.all([latestPlan(projectId), loadProject(projectId)])
  const doc = readAppDoc(project.previewScreens)
  if (!plan || project.status !== "awaiting_approval" || !isNewApp(doc)) return
  const key = foundationKey(plan, project.designDoc, doc.packages, timeZone)
  if (hasPrebuild(projectId, key)) return
  const usageRunId = `prebuild-${projectId}-${Date.now()}`
  // Its own usage context: not the planning run's (whose bill is settled when it ends), nor any of its waivers.
  let foundation!: Foundation
  // Its own turn, not a step of the planning run that started it; the turn ends when every part has landed.
  void outsideTrace(() =>
    traceTurn(projectId, { name: "prebuild", turnId: usageRunId }, () => {
      foundation = withUsageContext({ runId: usageRunId, projectId, step: "prebuild", waived: undefined, screenId: undefined, repair: undefined, background: true }, () =>
        startFoundation({ ...silentRun(projectId), timeZone }, plan, doc, project.designDoc)
      )
      return Promise.all(Object.values(foundation))
    })
  ).catch(() => {})
  keepPrebuild(projectId, { key, usageRunId, foundation })
}

export async function runGeneration(run: LiveRun, projectId: string) {
  const plan = await latestPlan(projectId)
  if (!plan) throw new Error("There is no plan to build yet.")
  await addRequestedPackages(run, projectId, plan.packages)
  const project = await loadProject(projectId)
  // Started now so the request overlaps the foundation work; every screen build then reads the same samples. The API can have
  // come in any message, and one the person was already told is broken (and moved on from) is left out.
  const said = userMessagesText(projectId)
  const apiSamples = said.then((text) => apiSamplesFor(text, { workingOnly: true, agreed: plan.apis }))
  const apis = said.then((text) => agreedApisGate([...(plan.apis ?? []), ...urlsIn(text)]))
  const doc = readAppDoc(project.previewScreens)
  const previous = new Map(doc.screens.map((s) => [s.id, s]))
  const dHash = dataHash(plan)
  const sHash = shellHash(plan)
  const cHash = componentsHash(plan)

  // The shell is the shared components, which follow the design; the layouts are compiled from the manifest, so a
  // navigation change with the same design needs no AI shell at all.
  const keepShell = doc.shellHash === sHash && !!doc.files?.["app/_layout.tsx"]
  const oldComponents = Object.fromEntries(Object.entries(doc.files ?? {}).filter(([p]) => isShellFile(p)))
  const keepComponents =
    keepShell ||
    (Object.keys(oldComponents).length > 0 &&
      // Projects built before componentsHash existed: the theme hash tracks the same design fields.
      (doc.componentsHash ? doc.componentsHash === cHash : doc.themes?.hash === themeHash(plan)))

  // Keep screens whose own spec, components and routes haven't changed; (re)build the rest, in plan order.
  const placement = planPlacement(plan)
  let screens: GeneratedScreen[] = plan.screens.map((s) => {
    const hash = screenBuildHash(plan, s)
    const prev = previous.get(s.id)
    const path = screenFile(placement, s.id)
    // Screens built before screenBuildHash existed carry the older, stricter hash.
    // Sign-in is new to this app, so the screen chosen for signing out was written without it.
    const needsAccount = s.account && !doc.files?.["hooks/useAuth.ts"]
    const current = !needsAccount && (prev?.specHash === hash || (prev?.specHash === screenSpecHash(plan, s, sHash) && keepShell))
    // A screen that only moved (pushed within a tab, under a drawer) keeps its code: its address is "/<id>" anywhere.
    return prev && prev.state === "ready" && current && keepComponents && prev.code
      ? { ...prev, name: s.name, specHash: hash, path }
      : { id: s.id, name: s.name, state: "pending", specHash: hash, path }
  })
  const todo = screens.filter((s) => s.state !== "ready").map((s) => s.id)
  const prebuilt = isNewApp(doc) ? takePrebuild(projectId, foundationKey(plan, project.designDoc, doc.packages, run.timeZone)) : undefined
  if (prebuilt) logTiming(projectId, "prebuild used", 0)
  noteSpan({ attrs: { prebuildUsed: !!prebuilt, screens: todo } })

  const progress = (): BuildProgress => ({ screens: screens.map(({ id, name, state }) => ({ id, name, state })) })
  await saveDoc(projectId, { ...doc, screens }, { status: "generating", screensCount: screens.length })
  run.emit({ type: "phase", phase: "generating" })

  const buildMsg = await saveMessage(projectId, {
    sender: "assistant",
    kind: "build",
    text: todo.length
      ? `Building ${todo.length} React Native ${todo.length === 1 ? "screen" : "screens, one at a time,"} on a switchable theme package.`
      : "Every screen is already up to date.",
    build: progress(),
  })
  run.emit({ type: "build_start", message: buildMsg, screens })

  // Data, themes and the shell don't depend on each other: build them in
  // parallel, or pick up the ones started while the plan waited for approval.
  const t0 = Date.now()
  run.emit({
    type: "status",
    text: keepShell ? "Creating the theme package and app data" : keepComponents ? "Updating navigation, themes and data" : "Setting up themes, data and navigation",
  })
  const themesReady = (prebuilt?.foundation.themes ?? buildThemes(run, plan, doc, project.designDoc)).then((t) => {
    logTiming(projectId, "foundation themes", Date.now() - t0)
    return t
  })
  const [{ data: schemaData, motion: dataMotion, seeded }, shellBuilt] = await traceSpan("step", "wait for data and shell", () => Promise.all([
    (prebuilt?.foundation.data ?? buildData(run, plan, doc, project.designDoc)).then((r) => {
      logTiming(projectId, "foundation schema", Date.now() - t0)
      const seeded = r.seeded.then(async (full) => {
        logTiming(projectId, "foundation seeds", Date.now() - t0)
        const tImages = Date.now()
        const withImages = await traceSpan("step", "seed-images", () => fillSeedImages(full, run))
        logTiming(projectId, "seed-images", Date.now() - tImages)
        return withImages
      })
      return { data: r.data, motion: r.motion, seeded }
    }),
    keepComponents
      ? Promise.resolve(oldComponents)
      : (prebuilt?.foundation.shell ?? shellFor(run, plan, doc, project.designDoc)).then((r) => {
          logTiming(projectId, "shell (components)", Date.now() - t0, `files=${Object.keys(r).length}`)
          return r
        }),
  ]))

  // The full seed records replace this when they land (seedsLanded below).
  let data = schemaData

  // Screens need the data model and motion level, not the theme colors (they
  // only read tokens, which every theme defines), so they don't wait for the
  // themes call: until it lands they build on a provisional package. It has
  // no hash, so a build that dies before the real themes arrive regenerates
  // them next time. Kept themes, or a data model kept without a motion level,
  // mean waiting is free or unavoidable.
  const themesCurrent = doc.themes?.hash === themeHash(plan) && !!doc.themes.themes.length
  let themes: ThemePackage
  if (themesCurrent || !dataMotion) {
    const t = await themesReady
    themes = { ...t, motion: themesCurrent ? t.motion : (dataMotion ?? t.motion) }
  } else {
    const list = doc.themes?.themes.length ? doc.themes.themes : fallbackThemes(plan)
    themes = { themes: list, activeId: list.some((t) => t.id === doc.themes?.activeId) ? doc.themes!.activeId : list[0].id, hash: "", motion: dataMotion }
  }
  run.emit({ type: "foundation", themes, data })

  // Project files: platform modules and config, then the shell. On the
  // Navigation and typed nav/data files come from the manifest compiler,
  // not the AI shell (Phase 6): the manifest is built once (or reused from
  // a previous edit) and recompiled on every build so it never drifts from
  // the plan. The component and motion kits ship the same way: platform
  // files, not AI-written.
  // platformFiles() always starts package.json from the base template, which
  // has none of a backend client's packages -- backend-conversion.ts only adds
  // those once, at connect time, into package.json directly, so every build
  // after that has to re-merge them or they silently vanish on any rebuild of
  // this file, even though the connected screens still need them.
  const client = appClientFor(doc.backend)
  const clientFiles = client ? await backendClientFiles(projectId, doc, client) : {}
  const platformFor = (t: ThemePackage) => {
    // The app's look comes from its design (a preset or the creator's design.md); a rebuild keeps what an edit already changed (sideFiles).
    const out: Record<string, string> = { ...platformFiles(plan, t, data), ...PLATFORM_KIT_FILES, [STYLE_PATH]: designStyleSource(project.designDoc), ...clientFiles }
    if (client && out["package.json"]) out["package.json"] = withDependencies(out["package.json"], client.dependencies)
    return out
  }
  let platform = platformFor(themes)
  const manifest = syncManifest({ ...doc, data }, plan)
  // The app's database sends pushes from the data model, the root layout opens them from the manifest: same taps.
  data = withFittedNotify(data, manifest.screens)
  // The data layer (a hook per collection, with a store behind it until a backend is connected) is written from the
  // data model, so every screen below is told the same hooks. A new app gets all of them; an app that has some gets
  // the missing ones; an older app that reads its stores directly keeps doing so.
  const freshApp = ![...previous.values()].some((s) => s.code)
  let sideFiles = {
    ...storedSideFiles(doc.files ?? {}, isShellFile),
    ...missingDataLayer(doc.files ?? {}, data, client ?? "local", projectId, freshApp),
    ...upgradedHooks(doc.files ?? {}, data, client ?? "local", projectId),
    ...settingsUpdate(doc.files ?? {}, doc.data, data, projectId),
  }
  // After the data layer: whether the app opens on sign-in depends on it having an account hook.
  const generated = traceSync("write navigation and types", () => compileManifest(manifest, { queryClientModule: client?.queryClientModule, features: backendFeatures(doc.backend), files: { ...platform, ...sideFiles } }))
  let files: ProjectFiles = { ...platform, ...shellBuilt, ...generated, ...sideFiles }
  // Kept components were checked when they were written.
  const shellFiles = keepComponents ? shellBuilt : await typecheckComponents(run, projectId, shellBuilt, files, doc.packages)
  files = { ...platform, ...shellFiles, ...generated, ...sideFiles }
  await saveDoc(projectId, { ...doc, screens, themes, data, files, manifest, shellHash: sHash, componentsHash: cHash })
  run.emit({ type: "files", files })

  // The real themes, once the parallel call lands (mid-build): the preview restyles, nothing is rebuilt.
  // The full seed records, once their call lands: the preview fills in, and
  // every screen's verdict waits for them (the render gate runs screens
  // against the seed data), so no screen is ever checked against examples only.
  const seedsLanded = seeded.then((full) => {
    data = withFittedNotify(full, manifest.screens)
    platform = platformFor(themes)
    files = { ...platform, ...shellFiles, ...generated, ...sideFiles }
    run.emit({ type: "foundation", themes, data })
    run.emit({ type: "files", files })
  })
  const themesLanded = themes.hash
    ? Promise.resolve()
    : themesReady.then((t) => {
        themes = { ...t, motion: themes.motion }
        platform = platformFor(themes)
        files = { ...platform, ...shellFiles, ...generated, ...sideFiles }
        run.emit({ type: "foundation", themes, data })
        run.emit({ type: "files", files })
      })

  // Several screens finish at once now, so progress saves are queued: each
  // write carries the latest state and they run one after another, in order.
  let saveChain: Promise<void> = Promise.resolve()
  const update = (screenId: string, patch: Partial<GeneratedScreen>) => {
    screens = screens.map((s) => (s.id === screenId ? { ...s, ...patch } : s))
    const snapshot = screens
    const build = progress()
    run.emit({ type: "build_progress", messageId: buildMsg.id, build })
    saveChain = saveChain
      .then(async () => {
        await saveScreens(projectId, snapshot)
        await db.update(messages).set({ pipelineData: build }).where(eq(messages.id, buildMsg.id))
      })
      .catch((e) => console.error("saving build progress failed", e))
    return saveChain
  }

  const components = () => Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("components/")))
  // What each screen is opened with, agreed before any screen is written, so callers and callees match.
  const contracts = routeContracts(plan, data)

  // What the plan says the app does, for the rules of the features it talks about.
  const brief = [plan.summary, ...plan.coreFeatures, ...plan.screens.flatMap((x) => [x.purpose, ...x.keyElements])].join("\n")

  // One status line for everything in flight.
  const active = new Set<string>()
  const statusText = () => (active.size ? `Building ${[...active].join(", ")}` : "Finishing up")

  let failures = 0
  const kept: string[] = []
  // The lead screen's first checked draft, the style reference for screens started before it's verified.
  let lead: { code: string; problems?: string } | undefined
  let releaseLead = () => {}
  const leadReady = new Promise<void>((resolve) => (releaseLead = resolve))

  const buildScreenBody = async (screenId: string, n: number, isLead = false) => {
    const spec = plan.screens.find((s) => s.id === screenId)!
    const path = screenFile(placement, spec.id)
    const ownControls = flowControls(plan.flows?.filter(isPlannedFlow)).filter((c) => c.screen === screenId)
    // A finished screen keeps the rest consistent; before one exists, the lead's draft does.
    const verified = screens.find((s) => s.state === "ready" && s.code && s.id !== screenId)?.code
    const reference = verified ?? (lead?.code || undefined)
    const referenceProblems = verified || !lead?.code ? undefined : lead.problems

    active.add(spec.name)
    void update(screenId, { state: "generating", error: undefined, code: undefined })
    run.emit({ type: "screen_start", id: screenId, index: n, total: todo.length })
    run.emit({ type: "status", text: statusText() })

    const started = Date.now()
    const hb = heartbeat(run, statusText)
    let code = ""
    let error: string | undefined
    let resetPending = false
    let attemptDraft = ""
    try {
      // A brand-new screen goes through the same change gateway an edit
      // does: the coder model (@/kit, typed @/nav and @/data/types), bounded
      // repair fed with real diagnostics, then parse/policy/tsc/render gates
      // before anything is kept. Snapshot the other screens built so far
      // once; concurrent siblings finishing mid-repair aren't picked up, same
      // as an edit's own single Workspace snapshot.
      const allFiles = { ...files, ...Object.fromEntries(screens.filter((s) => s.code && s.path).map((s) => [s.path!, s.code!])) }
      const prompt = verifiedNewScreenPrompt(spec, screenId, path, {
        manifest,
        data,
        hooks: describeExistingDataLayer(allFiles, data),
        components: components(),
        styleReference: reference?.slice(0, STYLE_REF_LIMIT),
        referenceProblems,
        contracts,
        motion: themes.motion ?? "subtle",
        design: plan.design,
        designDoc: project.designDoc,
        packages: doc.packages,
        apiSamples: await apiSamples,
        exemplar: exemplarFor(spec.layout, plan.design?.signature, screenId),
        flows: plan.flows,
        brief,
      })
      const model: ModelAdapter = async (turns, onDelta, opts) => {
        const reply = await screenCoderAdapter(turns, onDelta, opts)
        await traceSpan("step", "wait for sample data", () => seedsLanded)
        allFiles["data/seed.json"] = files["data/seed.json"]
        return reply
      }
      const result = await runChange({ files: allFiles, packages: doc.packages, currency: manifest.app.currency }, prompt, model, {
        debugFail: verifyDebugFail(),
        projectKey: projectId,
        requiredFiles: [path],
        extraGates: [flowControlsGate(path, ownControls), ...(spec.account ? [accountActionsGate(path)] : []), await apis],
        onDelta: (delta) => {
          hb.touch()
          // A retry that rewrites the file replaces the live preview (the
          // client clears its buffer for this screen id on screen_start); a
          // patch-only retry streams nothing, so the previous draft stays up.
          if (resetPending) {
            resetPending = false
            run.emit({ type: "screen_start", id: screenId, index: n, total: todo.length })
          }
          if (delta.length > attemptDraft.length) attemptDraft = delta
          run.emit({ type: "screen_delta", id: screenId, delta })
        },
        onState: (state, info) => {
          if (state === "writing" || state === "repairing") {
            resetPending = true
            attemptDraft = ""
            run.emit({ type: "status", text: state === "repairing" ? `Retrying ${spec.name}` : statusText() })
          }
          // The lead's first verdict releases the other screens: with its draft (the longest file it wrote), plus what the verifier rejected in it, if anything.
          if (isLead && !lead && (state === "committed" || (state === "verifying" && info?.startsWith("failed at")))) {
            lead = { code: attemptDraft, problems: state === "committed" ? undefined : info!.replace(/^failed at \w+: /, "") }
            releaseLead()
          }
        },
      })
      emitAttempts(run, result.attempts)
      if (result.state === "needs_user") {
        error = result.reason === "question" ? result.message : `Didn't pass the verified engine's checks after ${MAX_REPAIRS} repair rounds: ${result.message}`
        console.warn(`[build ${projectId}] screen ${screenId}: ${error}`)
      } else {
        code = result.ws.files[path]
        const extra = screenSideFiles(path, allFiles, result.ws.files, result.changed)
        if (Object.keys(extra).length) {
          sideFiles = { ...sideFiles, ...extra }
          files = { ...files, ...extra }
          run.emit({ type: "files", files })
        }
        logTiming(projectId, `screen ${screenId}`, Date.now() - started, `attempts=${result.attempts.length}`)
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "Generation failed."
      console.error("screen generation failed", screenId, e)
    } finally {
      hb.stop()
      // Whatever happened, the others never wait past the lead's own end.
      if (isLead) releaseLead()
    }

    active.delete(spec.name)
    const outcome = regenOutcome(previous.get(screenId), path, code, error)
    if (outcome.kept) kept.push(spec.name)
    if (outcome.failed) failures++
    // A kept previous version is still a failed rebuild, so it is free too.
    settleScreen(screenId, !!code)
    void update(screenId, outcome.patch)
    run.emit({ type: "screen_done", screen: screens.find((s) => s.id === screenId)! })
    if (active.size) run.emit({ type: "status", text: statusText() })
  }

  // The first screen sets the visual reference (unless one is already
  // built). The rest start at its first verdict rather than once it's fully
  // verified: a draft that failed goes along with the verifier's complaints,
  // so they learn from its mistakes instead of waiting out its repairs.
  const tBuild = Date.now()
  const buildScreen = (screenId: string, n: number, isLead = false) =>
    withUsageContext({ step: "screen", screenId }, () =>
      traceSpan("screen", `screen ${screenId}`, async (span) => {
        await buildScreenBody(screenId, n, isLead)
        const built = screens.find((s) => s.id === screenId)
        if (built?.state !== "ready") span.set({ status: "error", error: "The screen didn't build." })
      })
    )
  const queue = todo.map((id, n) => [id, n] as const)
  const drain = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await buildScreen(next[0], next[1])
  }
  const tasks: Promise<void>[] = []
  if (!screens.some((s) => s.state === "ready" && s.code) && queue.length) {
    const [id, n] = queue.shift()!
    // The lead's slot drains the queue once it's done, so concurrency stays at SCREEN_CONCURRENCY.
    tasks.push(buildScreen(id, n, true).then(drain))
    await Promise.race([leadReady, tasks[0]])
    logTiming(projectId, "lead screen released the rest", Date.now() - tBuild, lead?.problems ? "draft failed a check" : "draft passed")
  }
  // Each drain() takes its first screen synchronously, so this stops once the queue is spoken for.
  while (tasks.length < SCREEN_CONCURRENCY && queue.length) tasks.push(drain())
  await Promise.all(tasks)

  // A gateway outage can sink several screens at once (a 500 or 429 through its whole backoff). Once the rest
  // are done, give just those one more try after a pause: they never got a fair attempt, and a screen the
  // verifier rejected would fail the same way again, so it is not retried here.
  const lost = gatewayFailedIds(screens)
  if (lost.length) {
    run.emit({ type: "status", text: `The AI model dropped ${lost.length} ${lost.length === 1 ? "screen" : "screens"}, trying again` })
    await traceSpan("step", "wait before retry", () => new Promise((resolve) => setTimeout(resolve, GATEWAY_RECOVERY_MS)))
    failures -= lost.length
    const again = lost.map((id) => [id, todo.indexOf(id)] as const)
    const redo = async () => {
      for (let next = again.shift(); next; next = again.shift()) await buildScreen(next[0], next[1])
    }
    await Promise.all(Array.from({ length: Math.min(SCREEN_CONCURRENCY, again.length) }, redo))
  }
  await Promise.all([saveChain, themesLanded, seedsLanded])
  // Every prebuilt part has landed by now; its calls are billed with this build.
  if (prebuilt && run.runId) await adoptPrebuildUsage(prebuilt.usageRunId, run.runId)
  // Not one screen came out: the setup calls around them bought nothing either.
  if (todo.length && failures + kept.length === todo.length) waiveRun()
  logTiming(projectId, "screens (all)", Date.now() - tBuild, `count=${todo.length} concurrency=${SCREEN_CONCURRENCY}`)

  // The shell is kept; refresh only in case a later build changes it.
  files = { ...platform, ...shellFiles, ...generated, ...sideFiles }
  const finalDoc: AppDoc = { ...doc, screens, themes, data, files, manifest, shellHash: sHash, componentsHash: cHash }
  const tCommit = Date.now()
  const { version, doc: committedDoc } = await commitSnapshot(projectId, finalDoc, {
    author: project.userId,
    intent: todo.length ? `Built ${todo.length} screen${todo.length === 1 ? "" : "s"}` : "Rebuilt (no screens changed)",
    runId: run.runId,
  })
  // commitSnapshot may have pruned package.json/app.json; the client's code
  // tab is built from the files stream, not a fresh read of this commit, so
  // without this it would show the pre-prune files until reopened.
  logTiming(projectId, "commit-snapshot", Date.now() - tCommit)
  if (committedDoc.files && committedDoc.files !== files) run.emit({ type: "files", files: committedDoc.files })
  // Played before "ready" so the summary can say the features work; a flow check never fails the build.
  let flows: Awaited<ReturnType<typeof playFlows>> = null
  if (todo.length && !failures) {
    run.emit({ type: "status", text: "Trying the app out", since: Date.now() })
    flows = await traceSpan("step", "flows", () => playFlows(projectId)).catch((e) => (console.warn(`[build ${projectId}] user flows failed to run`, e instanceof Error ? e.message : e), null))
  }
  await setPhase(projectId, "ready")
  run.emit({ type: "phase", phase: "ready" })
  const done = screens.filter((s) => s.state === "ready").length
  const flowsNote = flows?.length && flows.every((f) => f.ok) ? ` I tried it the way a person would (${flows.map((f) => f.flow.toLowerCase()).join(", ")}), and it works.` : ""
  const keptNote = kept.length ? ` Kept the previous version of ${kept.join(", ")}.` : ""
  const summary = await saveMessage(projectId, {
    sender: "assistant",
    kind: "standard",
    text:
      (failures
        ? `${done} of ${screens.length} screens are ready. ${failures === 1 ? "One screen" : `${failures} screens`} didn't come out right; say "retry" and I'll rebuild ${failures === 1 ? "it" : "them"}.`
        : `${screens.length === 1 ? "Your screen is written in React Native." : `All ${screens.length} screens are written in React Native and wired together.`}${flowsNote} Tap through the app in **Preview**, see the code in **Code**, try other looks from the **theme menu** above the canvas, or select a screen and choose **Edit with AI**.`) + keptNote,
    version,
  })
  run.emit({ type: "message_done", message: summary })
  const broken = flows?.filter((f) => !f.ok) ?? []
  if (broken.length) await traceSpan("step", "flow-repair", () => repairFlows(run, projectId, broken)).catch((e) => console.warn(`[build ${projectId}] flow repair failed`, e instanceof Error ? e.message : e))
  if (todo.length && !failures) await traceSpan("step", "design polish", () => polishDesign(run, projectId)).catch((e) => console.warn(`[build ${projectId}] design polish failed`, e instanceof Error ? e.message : e))
}
