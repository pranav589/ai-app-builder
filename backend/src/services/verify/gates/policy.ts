// Everything a file's content could get wrong that isn't a syntax error:
// disallowed imports, platform rules the AI must follow, and style warnings.
// Ported from lib/app-project/project.ts checkFile, as structured diagnostics,
// plus the new rules Phase 2 adds (forbidden APIs).

import { PLATFORM_MODULES, importsOf, isAllowedImport, notAvailableMessage, resolveProjectImport } from "@app/shared/app-project/project"
import { isAppOwned } from "@app/shared/verify/ownership"
import type { Diagnostic, GateResult, Workspace } from "@app/shared/verify/types"
import { clientColumnDiagnostics } from "./client-columns"
import { dataBoundaryDiagnostics, dataLayerOf } from "./data-boundary"
import { deadControlDiagnostics } from "./dead-control"
import { kitStyleDiagnostics } from "./kit-style"
import { layoutDiagnostics } from "./layout"
import { loadingStateDiagnostics } from "./loading-state"
import { recordIdentityDiagnostics } from "./record-identity"
import { secretDiagnostics } from "./secrets"
import { parityDiagnostics } from "./parity"
import { owedAlertDiagnostics, reminderDiagnostics, schedulesReminders } from "./reminders"

// Public APIs are called from hooks only, so screens stay on the data-layer boundary and a connected app's
// conversion has one place to look.
const isHook = (file: string) => file.startsWith("hooks/")

const FORBIDDEN: { re: RegExp; code: string; message: string; allowed?: (file: string) => boolean }[] = [
  { re: /\bfetch\s*\(/, code: "network", allowed: isHook, message: `Network calls belong in a hook (hooks/use<Name>.ts), not in a screen or component: put the request in a hook and import it. Use local state (Zustand/useState) for the app's own data.` },
  { re: /\buseLiveFeed\b/, code: "network", allowed: isHook, message: `A live feed is read in a hook (hooks/use<Name>.ts), not in a screen or component: call useLiveFeed there, return its { data, isLoading, isLive, error }, and import that hook.` },
  { re: /\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/, code: "network", message: `App code can't open connections itself. For other people's changes to show by themselves, set "live": true on the collection in the manifest: its hook then brings them. For who is there, typing or a game's moves, give the collection of the record they share a "room". For a public API, use fetch in a hook; for a public feed that keeps sending (wss:// or server-sent events), useLiveFeed from "@/live-feed" in a hook.` },
  // react-native-web still has it, so the preview looks right; on a phone the spread is undefined, the layer stays in the
  // layout flow and a decorative overlay can stretch its parent to the height of the screen.
  { re: /\babsoluteFillObject\b/, code: "removed_api", message: "StyleSheet.absoluteFillObject was removed from React Native: use StyleSheet.absoluteFill (or position: \"absolute\" with top/left/right/bottom: 0)." },
  // pluralize returns the count with the word, so writing the count before it shows "4 4 recipes" (an app did).
  { re: /\{\s*([\w.?]+)\s*\}\s*\$?\{\s*pluralize\(\s*\1\s*,/, code: "pluralize_count", message: 'pluralize(n, "recipe", "recipes") already includes the number ("4 recipes"): drop the count written before it.' },
  { re: /\beval\s*\(|\bnew\s+Function\s*\(/, code: "eval", message: "eval and new Function aren't allowed." },
  // Defence in depth only: the render gate runs this code in-process, and reaching Function through a constructor chain
  // is how code escapes a jsdom window. A deny-list can't be exhaustive, so this is not the isolation boundary.
  { re: /\.\s*constructor\s*(?:\(|\.\s*constructor\b)|\[\s*["'`]constructor["'`]\s*\]|__proto__/, code: "eval", message: "Reaching Function through .constructor or __proto__ isn't allowed." },
]

const lineOf = (code: string, index: number) => code.slice(0, index).split("\n").length

// Reanimated hooks whose callback re-runs when shared values change, with the
// argument count that includes the dependency array. On device the worklets
// Babel plugin finds the shared values a callback reads; the preview compiles
// with Sucrase, so on web Reanimated only learns them from the dependency
// array, and without one the animation silently freezes after its first frame.
const REACTIVE_HOOKS: Record<string, number> = { useAnimatedStyle: 2, useAnimatedProps: 2, useDerivedValue: 2, useAnimatedReaction: 3 }
const LAYOUT_PROP = /\b(width|height|top|left|right|bottom|margin\w*|padding\w*)\s*:/

/** The top-level arguments of the call whose "(" is at `open`, as source text (comments already stripped). */
function callArgs(code: string, open: number): string[] {
  const args: string[] = []
  let depth = 0
  let start = open + 1
  for (let i = open; i < code.length; i++) {
    const c = code[i]
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < code.length && code[i] !== c; i++) if (code[i] === "\\") i++
    } else if (c === "(" || c === "[" || c === "{") depth++
    else if (c === ")" || c === "]" || c === "}") {
      if (--depth === 0) {
        args.push(code.slice(start, i))
        break
      }
    } else if (c === "," && depth === 1) {
      args.push(code.slice(start, i))
      start = i + 1
    }
  }
  return args.map((a) => a.trim()).filter(Boolean)
}

export function reanimatedDiagnostics(file: string, body: string): Diagnostic[] {
  const out: Diagnostic[] = []
  for (const m of body.matchAll(new RegExp(`\\b(${Object.keys(REACTIVE_HOOKS).join("|")})\\s*(?:<[^>()]*>)?\\s*\\(`, "g"))) {
    const hook = m[1]
    const args = callArgs(body, m.index + m[0].length - 1)
    const line = lineOf(body, m.index)
    if (args.length < REACTIVE_HOOKS[hook])
      out.push({
        gate: "policy",
        code: "reanimated_deps",
        severity: "error",
        file,
        line,
        message: `${hook} needs a dependency array as its last argument listing the shared values and props it reads, e.g. ${hook === "useAnimatedReaction" ? "useAnimatedReaction(() => progress.value, (v) => { ... }, [progress])" : `${hook}(() => ({ opacity: progress.value }), [progress])`}. Without it the animation freezes in the web preview.`,
      })
    if (hook === "useAnimatedStyle" && args[0] && LAYOUT_PROP.test(args[0]))
      out.push({
        gate: "policy",
        code: "animated_layout_prop",
        severity: "warning",
        file,
        line,
        message: "Animate transform and opacity (translateX/Y, scale) rather than width/height/top/margin/padding: layout props re-run layout on every frame.",
      })
  }
  return out
}

export const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")

/** Color literals other than white, black and their rgba forms (scrims, shadows). */
export const literalColors = (body: string) =>
  [...body.matchAll(/["'`](#[0-9a-fA-F]{3,8})["'`]|(rgba?\([^)]*\))/g)].filter(
    (m) => !/#(fff|ffffff|000|000000)\b/i.test(m[1] ?? "") && !/rgba?\(\s*(0\s*,\s*0\s*,\s*0|255\s*,\s*255\s*,\s*255)\b/.test(m[2] ?? "")
  )

/** The rules that are about how a screen looks. They keep the AI's designs in order; what a person does by hand is their choice. */
const isDesignRule = (code: string) => code === "literal_color" || code === "kit_style" || code.startsWith("layout_")

/** The same rules for a change a person made themselves, in the canvas. */
export function handEditPolicyGate(...args: Parameters<typeof policyGate>): GateResult {
  const result = policyGate(...args)
  const diagnostics = result.diagnostics.map((d): Diagnostic => (isDesignRule(d.code) ? { ...d, severity: "warning" } : d))
  return { ...result, diagnostics, ok: !diagnostics.some((d) => d.severity === "error") }
}

/**
 * Only checks the files this change touched (`changed`); a project built
 * before this gate existed can have unrelated files that would never pass
 * it, and an edit elsewhere shouldn't be blocked by those. Import resolution
 * still sees every file, so a changed file can still reference an unchanged
 * one. `changed` omitted means check everything (a fresh build).
 *
 * `base` is the workspace before this attempt, if any: several rules only
 * block a file for adding a violation, not for one it already had.
 */
export function policyGate(ws: Workspace, changed?: string[], _key?: string, base?: Workspace): GateResult {
  const t0 = performance.now()
  // Every file, not only the changed ones (see client-columns.ts).
  const diagnostics: Diagnostic[] = clientColumnDiagnostics(ws)
  const scope = changed ? new Set(changed) : null
  const layer = dataLayerOf(ws)
  const scheduled = schedulesReminders(ws)

  for (const [file, code] of Object.entries(ws.files)) {
    if (!isAppOwned(file)) continue
    if (scope && !scope.has(file)) continue
    const prevCode = base?.files[file]

    for (const spec of importsOf(code)) {
      if (PLATFORM_MODULES.includes(spec)) continue
      // Hand-written scheduling leaves ghost reminders behind. A file that already did it may keep doing so.
      if (spec === "expo-notifications" && !(prevCode !== undefined && importsOf(prevCode).includes(spec)))
        diagnostics.push({ gate: "policy", code: "direct_notifications", severity: "error", file, message: `Don't import expo-notifications: use "@/notifications" (see REMINDERS).` })
      if (spec.startsWith("@/") || spec.startsWith(".")) {
        if (!resolveProjectImport(file, spec, ws.files))
          diagnostics.push({ gate: "policy", code: "import_not_resolved", severity: "error", file, message: `Import "${spec}" does not resolve to a file in the project.` })
      } else if (!isAllowedImport(spec, ws.packages)) {
        diagnostics.push({
          gate: "policy",
          code: "import_not_allowed",
          severity: "error",
          file,
          message: notAvailableMessage(spec, ws.packages),
        })
      }
    }

    diagnostics.push(...dataBoundaryDiagnostics(file, code, layer, base?.files[file]))
    if (layer) diagnostics.push(...loadingStateDiagnostics(file, code, base?.files[file]))
    diagnostics.push(...layoutDiagnostics(file, code, base?.files[file]))
    diagnostics.push(...kitStyleDiagnostics(file, code, base?.files[file]))
    diagnostics.push(...secretDiagnostics(file, code))
    diagnostics.push(...parityDiagnostics(file, code))
    diagnostics.push(...deadControlDiagnostics(file, code, base?.files[file]))
    diagnostics.push(...recordIdentityDiagnostics(file, code, base?.files[file]))
    diagnostics.push(...reminderDiagnostics(ws, file, code, scheduled, base?.files[file]), ...owedAlertDiagnostics(ws, file, scheduled, base?.files[file]))

    if (file.startsWith("app/") && !/export\s+default\b/.test(code))
      diagnostics.push({ gate: "policy", code: "missing_default_export", severity: "error", file, message: "The file must have a default export (the screen component)." })

    const body = stripComments(code)
    for (const f of FORBIDDEN) {
      if (f.allowed?.(file)) continue
      const m = f.re.exec(body)
      if (m) diagnostics.push({ gate: "policy", code: f.code, severity: "error", file, line: lineOf(body, m.index), message: f.message })
    }
    diagnostics.push(...reanimatedDiagnostics(file, body))

    // Hard-coded colors don't follow the theme (dark mode, the theme switcher, the app's palette), so a change
    // that adds them is rejected. A file that already had them (built before this was enforced) may keep its
    // count, so an unrelated edit to it isn't blocked.
    const literal = literalColors(body)
    const before = prevCode === undefined ? 0 : literalColors(stripComments(prevCode)).length
    if (literal.length > 2)
      diagnostics.push({
        gate: "policy",
        code: "literal_color",
        severity: literal.length > before ? "error" : "warning",
        file,
        line: lineOf(body, literal[0].index!),
        message: `Found ${literal.length} hard-coded colors. Use theme colors from useTheme()/createStyles instead (t.colors.*, or t.gradients.* from useTokens()); only #fff, #000 and rgba black/white are allowed, for scrims and shadows.`,
      })
  }
  const blocking = diagnostics.filter((d) => d.severity === "error")
  return { gate: "policy", ok: blocking.length === 0, ms: performance.now() - t0, diagnostics }
}
