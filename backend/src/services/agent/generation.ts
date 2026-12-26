import { eq } from "drizzle-orm"

import { db, messages } from "@/db"
import { readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import { emptyDataModel, normalizeDataModel, withSeeds, type DataModel } from "@app/shared/app-runtime/data-model"
import { blankImageDescriptions } from "@app/shared/app-runtime/image-fields"
import { asMotionLevel, baseThemeFromPlan, fallbackThemes, normalizeThemes, type AppTheme, type MotionLevel, type ThemePackage } from "@app/shared/app-runtime/theme"
import { autoImport, checkFile, projectExports, screenPath, type ProjectFiles } from "@app/shared/app-project/project"
import { undefinedNames } from "@/lib/app-project/analyze"
import { applyHunks } from "@/lib/app-project/patch"
import { ICONS } from "@app/shared/app-project/icons"
import { platformFiles } from "@/lib/app-project/templates"
import { describeExistingDataLayer, missingDataLayer, upgradedHooks } from "@/lib/app-project/data-layer"
import { designStyleSource, STYLE_PATH } from "@/lib/app-project/design-style"
import { PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import { backendClientFiles } from "@/lib/app-backend/client-config"
import { appClientFor } from "@/lib/app-backend/clients"
import { withDependencies } from "@/lib/app-project/api-client"
import { compileManifest } from "@app/shared/manifest/compile"
import { syncManifest } from "@app/shared/manifest/migrate"
import { withFittedNotify } from "@app/shared/manifest/push"
import { coderAdapter } from "@/lib/verify/coder"
import { polishDesign } from "./design-polish"
import { playFlows, repairFlows } from "./flow-check"
import { MAX_REPAIRS, runChange, type ModelAdapter } from "@/lib/verify/run"
import { verifiedNewScreenPrompt } from "@/lib/verify/prompts"
import { exemplarFor } from "./exemplars"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { toolCallsToFileMap, type ToolCallLog } from "@/lib/verify/tools"
import { commitSnapshot } from "@/lib/versions/store"
import { getAgents, heartbeat, runWithTools } from "./agents"
import { regenOutcome, screenSideFiles, storedSideFiles, withAccountFeaturesIfSignIn } from "./generation-guard"
import { addRequestedPackages } from "./add-packages"
import { latestPlan, loadProject, saveDoc, saveMessage, saveScreens, setPhase, userMessagesText } from "./history"
import { gatewayFailedIds } from "./retry-screens"
import { fillSeedImages } from "./seed-images"
import {
  fixPrompt,
  foundationPrompt,
  type FoundationPart,
  layoutsPrompt,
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
import { sampleClock } from "./time-zone"
import type { AppPlan, BuildProgress, GeneratedScreen } from "@app/shared/agent/types"
import { emitAttempts, verifyDebugFail } from "./verify-glue"
import { apiSamplesFor } from "../api-probe/sample"
import { logTiming } from "../timing"
import { settleScreen, waiveRun, withUsageContext } from "../usage/context"
import { silentRun } from "./run-store"
import { adoptPrebuildUsage, foundationKey, hasPrebuild, keepPrebuild, takePrebuild } from "./prebuild"

// ---------------------------------------------------------------- foundation

/** One foundation call; never throws (a broken AI answer means the caller uses its fallback). */
async function foundationCall(run: LiveRun, plan: AppPlan, part: FoundationPart, designDoc: string | null, existing?: DataModel) {
  const { foundation } = getAgents()
  const hb = heartbeat(run, () => "Creating the theme package and app data")
  try {
    const base = fallbackThemes(plan)[0]
    const { toolCalls } = await withUsageContext({ step: `foundation:${part}` }, () => runWithTools(foundation, foundationPrompt(plan, base, sampleClock(run.timeZone), part, existing, designDoc)))
    return toolCallsToFoundation(toolCalls)
  } catch (e) {
    console.warn(`foundation (${part}) generation failed, using fallbacks`, e instanceof Error ? e.message : e)
    return null
  } finally {
    hb.stop()
  }
}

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
    const parsed = await foundationCall(run, plan, "schema", designDoc, doc.data)
    const hash = parsed?.data ? dHash : ""
    const fresh = parsed?.data ? withAccountFeaturesIfSignIn(plan, normalizeDataModel(parsed.data, hash)) : emptyDataModel(hash)
    data = doc.data ? mergeDataModels(doc.data, fresh, hash) : fresh
    motion = parsed?.motion ? asMotionLevel(parsed.motion) : undefined
  }
  // Collections still on a single example record (just written, or left so
  // by a build that stopped before its seeds landed) get their full seed data.
  const thin = data.collections.filter((c) => c.seed.length <= 1)
  const schema = data
  const seeded = thin.length ? foundationCall(run, plan, "seeds", designDoc, { ...schema, collections: thin }).then((r) => withSeeds(schema, r?.data)) : Promise.resolve(schema)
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
  return {
    collections: [...old.collections, ...next.collections.filter((c) => !names.has(c.name))],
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
  const fixed = autoImport(code, exports)
  const problems = checkFile(path, fixed, files, { packages })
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
  return { code: current, problems }
}

/** Only syntax and import problems stop a file from running; style warnings don't. */
const blocking = (problems: string[]) => problems.filter((p) => !p.startsWith("Found "))

// ---------------------------------------------------------------- app shell

const SHELL_PATH = /^(app\/_layout\.tsx|app\/\(tabs\)\/_layout\.tsx|components\/[\w-]+\.tsx?)$/

/** Fallback layouts (root stack with its modals, native tabs), used only where the AI's shell didn't produce a working file. */
function templateShell(plan: AppPlan): ProjectFiles {
  const modals = plan.screens.filter((s) => s.presentation === "modal")
  const out: ProjectFiles = {
    "app/_layout.tsx": `import { Stack } from "expo-router"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { SafeAreaProvider } from "react-native-safe-area-context"
import { ThemeProvider, useTheme } from "@/theme"

// The theme background on the root view and the stack's content keeps the window's white from showing for a frame while a screen is pushed or popped.
function RootStack() {
  const t = useTheme()
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: t.colors.background }}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.background } }}>
${modals.map((s) => `        <Stack.Screen name="${s.id}" options={{ presentation: "modal" }} />`).join("\n")}
      </Stack>
    </GestureHandlerRootView>
  )
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <RootStack />
      </SafeAreaProvider>
    </ThemeProvider>
  )
}
`,
  }
  const tabs = plan.screens.filter((s) => s.presentation === "tab")
  if (tabs.length) {
    // Native tabs with icons picked from the shared vocabulary by name.
    const icon = (s: (typeof tabs)[number]) => {
      const words = `${s.id} ${s.name}`.toLowerCase()
      return ICONS.find((i) => words.includes(i.md.split("_")[0]) || words.includes(i.sf.split(".")[0])) ?? ICONS[0]
    }
    out["app/(tabs)/_layout.tsx"] = `import { NativeTabs } from "expo-router/native-tabs"
import { useTheme } from "@/theme"

export default function TabsLayout() {
  const t = useTheme()
  return (
    <NativeTabs tintColor={t.colors.primary} backgroundColor={t.colors.surface} indicatorColor={t.colors.primarySoft} iconColor={{ default: t.colors.textMuted, selected: t.colors.primary }} labelStyle={{ default: { color: t.colors.textMuted }, selected: { color: t.colors.primary } }}>
${tabs
  .map((s) => {
    const i = icon(s)
    return `      <NativeTabs.Trigger name="${s.id}">
        <NativeTabs.Trigger.Label>${s.name.replace(/[<>{}]/g, "")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "${i.sf}", selected: "${i.sfSelected}" }} md="${i.md}" />
      </NativeTabs.Trigger>`
  })
  .join("\n")}
    </NativeTabs>
  )
}
`
  }
  return out
}

const LAYOUT_PATH = /^(app\/_layout\.tsx|app\/\(tabs\)\/_layout\.tsx)$/

/**
 * Layouts and the app's own shared components, written by the AI; files are
 * checked in parallel. With `keep`, the components stay as they are and only
 * the layouts are written (a navigation change with the same design).
 */
async function buildShell(
  run: LiveRun,
  plan: AppPlan,
  theme: AppTheme,
  platform: ProjectFiles,
  plannedPaths: string[],
  designDoc: string | null,
  packages: Record<string, string> | undefined,
  keep?: { components: ProjectFiles; layouts: ProjectFiles }
): Promise<ProjectFiles> {
  const templates = templateShell(plan)
  const { shell } = getAgents()
  const hb = heartbeat(run, () => (keep ? "Updating navigation" : "Setting up navigation and components"))
  let toolCalls: ToolCallLog = []
  try {
    ;({ toolCalls } = await withUsageContext({ step: "shell" }, () => runWithTools(shell, keep ? layoutsPrompt(plan, theme, keep.layouts, keep.components, designDoc) : shellPrompt(plan, theme, designDoc, packages))))
  } catch (e) {
    console.warn("shell generation failed", e instanceof Error ? e.message : e)
  } finally {
    hb.stop()
  }
  const hasTabs = plan.screens.some((s) => s.presentation === "tab")
  const allowed = keep ? LAYOUT_PATH : SHELL_PATH
  const generated = Object.fromEntries(
    Object.entries(toolCallsToFileMap(toolCalls)).filter(([p]) => allowed.test(p) && (hasTabs || !p.startsWith("app/(tabs)/")))
  )
  // Screens don't exist yet, but layouts may reference their files.
  const placeholders = Object.fromEntries(plannedPaths.map((p) => [p, ""]))
  const all: ProjectFiles = { ...platform, ...placeholders, ...keep?.components, ...generated }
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
  const out: ProjectFiles = { ...keep?.components, ...Object.fromEntries(checked.filter((x): x is readonly [string, string] => !!x)) }
  for (const [path, code] of Object.entries(templates)) out[path] ??= code
  return out
}

/**
 * Type-checks newly written shared components against the real data model, which doesn't exist yet while the shell
 * is written. Screens pass the type and render gates; components only get inspectFile, so a bad one (Postmark's
 * `t.shadow.sm`, when shadows live in useTokens()) crashed every screen that used it. Fixed like any shell file, or
 * dropped, as buildShell does, so no screen is built on it.
 */
export async function typecheckComponents(run: LiveRun, projectKey: string, shell: ProjectFiles, files: ProjectFiles, packages?: Record<string, string>): Promise<ProjectFiles> {
  const paths = Object.keys(shell).filter((p) => p.startsWith("components/") && /\.tsx?$/.test(p))
  if (!paths.length) return shell
  const errorsIn = (r: Awaited<ReturnType<typeof typecheckGate>>, path: string) =>
    r.diagnostics.filter((d) => d.severity === "error" && d.file === path).map((d) => `Type error at line ${d.line} (${d.code}): ${d.message}`)
  const first = await typecheckGate({ files, packages }, paths, projectKey)
  const out = { ...shell }
  for (const path of paths) {
    if (!errorsIn(first, path).length) continue
    const recheck = async (code: string) => errorsIn(await typecheckGate({ files: { ...files, [path]: code }, packages }, [path], projectKey), path)
    const r = await checkAndFix(run, path, shell[path], files, path.replace(/^components\//, ""), [], recheck, packages)
    if (blocking(r.problems).length) {
      console.warn("dropping shell component", path, r.problems)
      delete out[path]
    } else out[path] = r.code
  }
  return out
}

// ---------------------------------------------------------------- screen generation

const STYLE_REF_LIMIT = 12_000

/** Screens built at the same time after the first one (AI_SCREEN_CONCURRENCY to change). */
/** How long to let a gateway outage clear before the end-of-build second try at the screens it dropped. */
const GATEWAY_RECOVERY_MS = 20_000
const SCREEN_CONCURRENCY =Math.max(1, Math.min(6, Number(process.env.AI_SCREEN_CONCURRENCY) || 3))

/** The shell for `plan` on top of what the app already has. Designed against the plan's own palette, which is what the theme package's first theme is anyway. */
function shellFor(run: LiveRun, plan: AppPlan, doc: AppDoc, designDoc: string | null, keep?: { components: ProjectFiles; layouts: ProjectFiles }) {
  const designTheme = baseThemeFromPlan(plan)
  return buildShell(
    run,
    plan,
    designTheme,
    // Only the file paths matter for checking the shell's imports.
    { ...platformFiles(plan, { themes: [designTheme], activeId: designTheme.id, hash: "" }, doc.data ?? emptyDataModel()), ...PLATFORM_KIT_FILES },
    plan.screens.map(screenPath),
    designDoc,
    doc.packages,
    keep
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
export async function prebuildFoundation(projectId: string): Promise<void> {
  const [plan, project] = await Promise.all([latestPlan(projectId), loadProject(projectId)])
  const doc = readAppDoc(project.previewScreens)
  if (!plan || project.status !== "awaiting_approval" || !isNewApp(doc)) return
  const key = foundationKey(plan, project.designDoc, doc.packages)
  if (hasPrebuild(projectId, key)) return
  const usageRunId = `prebuild-${projectId}-${Date.now()}`
  // Its own usage context: not the planning run's (whose bill is settled when it ends), nor any of its waivers.
  const foundation = withUsageContext({ runId: usageRunId, projectId, step: "prebuild", waived: undefined, screenId: undefined, repair: undefined, background: true }, () =>
    startFoundation(silentRun(projectId), plan, doc, project.designDoc)
  )
  keepPrebuild(projectId, { key, usageRunId, foundation })
}

export async function runGeneration(run: LiveRun, projectId: string) {
  const plan = await latestPlan(projectId)
  if (!plan) throw new Error("There is no plan to build yet.")
  await addRequestedPackages(run, projectId, plan.packages)
  const project = await loadProject(projectId)
  // Started now so the request overlaps the foundation work; every screen build then reads the same samples. The API can have
  // come in any message, and one the person was already told is broken (and moved on from) is left out.
  const apiSamples = userMessagesText(projectId).then((text) => apiSamplesFor(text, { workingOnly: true }))
  const doc = readAppDoc(project.previewScreens)
  const previous = new Map(doc.screens.map((s) => [s.id, s]))
  const dHash = dataHash(plan)
  const sHash = shellHash(plan)
  const cHash = componentsHash(plan)

  // The shell is two parts: shared components (follow the design) and layouts
  // (follow the tab/modal structure). A navigation change only redoes the layouts.
  const keepShell = doc.shellHash === sHash && !!doc.files?.["app/_layout.tsx"]
  const oldComponents = Object.fromEntries(Object.entries(doc.files ?? {}).filter(([p]) => /^components\/[\w-]+\.tsx?$/.test(p)))
  const keepComponents =
    keepShell ||
    (Object.keys(oldComponents).length > 0 &&
      // Projects built before componentsHash existed: the theme hash tracks the same design fields.
      (doc.componentsHash ? doc.componentsHash === cHash : doc.themes?.hash === themeHash(plan)))

  // Keep screens whose own spec, components and routes haven't changed; (re)build the rest, in plan order.
  let screens: GeneratedScreen[] = plan.screens.map((s) => {
    const hash = screenBuildHash(plan, s)
    const prev = previous.get(s.id)
    const path = screenPath(s)
    // Screens built before screenBuildHash existed carry the older, stricter hash.
    const current = prev?.specHash === hash || (prev?.specHash === screenSpecHash(plan, s, sHash) && keepShell)
    return prev && prev.state === "ready" && current && keepComponents && prev.code && prev.path === path
      ? { ...prev, name: s.name, specHash: hash }
      : { id: s.id, name: s.name, state: "pending", specHash: hash, path }
  })
  const todo = screens.filter((s) => s.state !== "ready").map((s) => s.id)
  const prebuilt = isNewApp(doc) ? takePrebuild(projectId, foundationKey(plan, project.designDoc, doc.packages)) : undefined
  if (prebuilt) logTiming(projectId, "prebuild used", 0)

  const progress = (): BuildProgress => ({ screens: screens.map(({ id, name, state }) => ({ id, name, state })) })
  await saveDoc(projectId, { ...doc, screens }, { status: "generating", screensCount: screens.length })
  run.emit({ type: "phase", phase: "generating" })

  const buildMsg = await saveMessage(projectId, {
    sender: "assistant",
    kind: "build",
    text: todo.length
      ? `Building ${todo.length} React Native ${todo.length === 1 ? "screen" : "screens"}, one at a time, on a switchable theme package.`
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
  const [{ data: schemaData, motion: dataMotion, seeded }, shellBuilt] = await Promise.all([
    (prebuilt?.foundation.data ?? buildData(run, plan, doc, project.designDoc)).then((r) => {
      logTiming(projectId, "foundation schema", Date.now() - t0)
      const seeded = r.seeded.then(async (full) => {
        logTiming(projectId, "foundation seeds", Date.now() - t0)
        const tImages = Date.now()
        const withImages = await fillSeedImages(full, run)
        logTiming(projectId, "seed-images", Date.now() - tImages)
        return withImages
      })
      return { data: r.data, motion: r.motion, seeded }
    }),
    keepShell
      ? Object.fromEntries(Object.entries(doc.files!).filter(([p]) => SHELL_PATH.test(p)))
      : (
          prebuilt?.foundation.shell ??
          shellFor(
            run,
            plan,
            doc,
            project.designDoc,
            // Same design: keep the components (screens are built on them) and redo only the layouts.
            keepComponents
              ? { components: oldComponents, layouts: Object.fromEntries(Object.entries(doc.files ?? {}).filter(([p]) => LAYOUT_PATH.test(p))) }
              : undefined
          )
        ).then((r) => {
          logTiming(projectId, "shell (layouts+components)", Date.now() - t0, `files=${Object.keys(r).length}`)
          return r
        }),
  ])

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
    ...storedSideFiles(doc.files ?? {}, (p) => SHELL_PATH.test(p)),
    ...missingDataLayer(doc.files ?? {}, data, client ?? "local", projectId, freshApp),
    ...upgradedHooks(doc.files ?? {}, data, client ?? "local", projectId),
  }
  // After the data layer: whether the app opens on sign-in depends on it having an account hook.
  const generated = compileManifest(manifest, { queryClientModule: client?.queryClientModule, files: { ...platform, ...sideFiles } })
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
    const path = screenPath(spec)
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
      })
      const model: ModelAdapter = async (turns, onDelta) => {
        const reply = await coderAdapter(turns, onDelta)
        await seedsLanded
        allFiles["data/seed.json"] = files["data/seed.json"]
        return reply
      }
      const result = await runChange({ files: allFiles, packages: doc.packages }, prompt, model, {
        debugFail: verifyDebugFail(),
        projectKey: projectId,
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
  const buildScreen = (screenId: string, n: number, isLead = false) => withUsageContext({ step: "screen", screenId }, () => buildScreenBody(screenId, n, isLead))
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
    await new Promise((resolve) => setTimeout(resolve, GATEWAY_RECOVERY_MS))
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
    flows = await playFlows(projectId).catch((e) => (console.warn(`[build ${projectId}] user flows failed to run`, e instanceof Error ? e.message : e), null))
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
        : `All ${screens.length} screens are written in React Native and wired together.${flowsNote} Tap through the app in **Preview**, see the code in **Code**, try other looks from the **theme menu** above the canvas, or select a screen and choose **Edit with AI**.`) + keptNote,
    version,
  })
  run.emit({ type: "message_done", message: summary })
  const broken = flows?.filter((f) => !f.ok) ?? []
  if (broken.length) await repairFlows(run, projectId, broken).catch((e) => console.warn(`[build ${projectId}] flow repair failed`, e instanceof Error ? e.message : e))
  if (todo.length && !failures) await polishDesign(run, projectId).catch((e) => console.warn(`[build ${projectId}] design polish failed`, e instanceof Error ? e.message : e))
}
