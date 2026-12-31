// What the coder model sees for a given request (Phase 7). The model's
// system prompt (VERIFIED_CODER_INSTRUCTIONS) is the stable prefix: it never
// changes between calls, so a provider that caches repeated prefixes caches
// it for free (lib/verify/coder.ts sends it once, as the Agent's own
// `instructions`, not per turn). This module decides the one thing that
// still varies per request: which files, of everything in the workspace,
// are worth spending tokens on.
//
// Ported from poc/verified-code/src/agent/context.ts selectFiles.

import type { AppManifest } from "@app/shared/manifest/schema"
import { screenFile } from "@app/shared/manifest/routes"
import { TAB_BAR_PATH } from "@app/shared/manifest/tab-bar"
import { importsOf } from "@app/shared/app-project/project"
import { isAppOwned } from "@app/shared/verify/ownership"
import type { Workspace } from "@app/shared/verify/types"

/**
 * The target files plus the local components/lib files they import, one
 * level deep (so a screen built on a shared component doesn't get rewritten
 * blind to it). Falls back to every app-owned file when `targetPaths` is
 * empty or none of them exist yet (a request that doesn't name a screen, or
 * names one that's still being planned).
 */
export function selectFiles(ws: Workspace, targetPaths: string[]): { path: string; code: string }[] {
  const everyAppFile = () =>
    Object.entries(ws.files)
      .filter(([p]) => isAppOwned(p))
      .map(([path, code]) => ({ path, code }))

  const picked = new Set<string>()
  const follow = (code: string, specs: string[]) => {
    for (const spec of importsOf(code)) {
      if (!specs.some((s) => spec.startsWith(s))) continue
      const p = spec.slice(2)
      for (const f of [p, `${p}.tsx`, `${p}.ts`]) if (ws.files[f] !== undefined) picked.add(f)
    }
  }
  for (const target of targetPaths) {
    if (ws.files[target] === undefined) {
      // A tab bar about to be written: a screen it will sit under shows the app's style.
      const manifest = ws.manifest as AppManifest | undefined
      const home = target === TAB_BAR_PATH && manifest?.navigation.tabs.length ? screenFile(manifest, manifest.navigation.tabs[0]) : undefined
      if (home && ws.files[home] !== undefined) picked.add(home)
      continue
    }
    picked.add(target)
    follow(ws.files[target], ["@/components/", "@/hooks/", "@/lib/", "@/stores/"])
  }
  // A hook is the one file a screen reaches its data through, so an edit to the data also needs the store behind it (one level further).
  for (const p of [...picked]) if (p.startsWith("hooks/")) follow(ws.files[p], ["@/stores/"])
  if (!picked.size) return everyAppFile()
  return [...picked].sort().map((path) => ({ path, code: ws.files[path] }))
}

const WRITES = /\b(create|update|remove)\b/

/** Whether code takes a write function from a hook, as `const { create } = useX()` or `x.create(...)` on `const x = useX()`. */
function writesThrough(code: string, hook: string): boolean {
  if ([...code.matchAll(new RegExp(`\\{([^{}]*)\\}\\s*=\\s*${hook}\\(`, "g"))].some((m) => WRITES.test(m[1]))) return true
  return [...code.matchAll(new RegExp(`(\\w+)\\s*=\\s*${hook}\\(`, "g"))].some((m) => new RegExp(`\\b${m[1]}\\.(create|update|remove)\\b`).test(code))
}

/**
 * The other screens and components that save the data these files show. What looks wrong in a list is often saved wrong
 * by a form the list never imports, and a model that can't see the form changes the list instead.
 */
export function writersBehind(ws: Workspace, files: { path: string; code: string }[]): { path: string; code: string }[] {
  const shown = new Set(files.map((f) => f.path))
  const hooks = new Set(files.flatMap((f) => importsOf(f.code)).filter((spec) => spec.startsWith("@/hooks/")))
  return Object.entries(ws.files)
    .filter(([p, code]) => /^(app|components)\//.test(p) && isAppOwned(p) && !shown.has(p) && importsOf(code).some((spec) => hooks.has(spec) && writesThrough(code, spec.split("/").pop()!)))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, code]) => ({ path, code }))
}

const SAYS_MISSING = /\b(?:do not|don['’]t|didn['’]t|wasn['’]t) (?:have|get|given)\b|\bcan(?:not|['’]t) see\b|\b(?:send|share|paste|give|show) (?:me|it|that|the)\b/i

/** "the Forecast screen" for app/(tabs)/forecast.tsx: replies are written for the person, so they name a screen and not its file. */
function namesScreen(path: string, reply: string): boolean {
  const name = /^app\/(?:.*\/)?([a-z][\w-]*)\.tsx$/.exec(path)?.[1]
  return !!name && name !== "index" && new RegExp(`\\b${name.replace(/[-_]/g, "[ -]")}(?: (?:screen|tab|page))`, "i").test(reply)
}

/** App files a reply names that weren't in its prompt: the model is asking to see them, and only we can show them. */
export const filesAskedFor = (ws: Workspace, shown: { path: string }[], reply: string): string[] =>
  Object.keys(ws.files).filter((p) => isAppOwned(p) && !shown.some((f) => f.path === p) && (reply.includes(p) || (SAYS_MISSING.test(reply) && namesScreen(p, reply))))

const MAX_STORE_CHARS = 2000

/**
 * One line per store in the app: its path, exported store and state fields. An edit only gets the stores its target
 * files import, so without this a hook that should read another collection's store (or a hook importing the wrong
 * one) can't see the right one exists, and the model asks or writes a duplicate. A store the AI wrote itself (settings,
 * a cart) has no fixed shape to read the fields from and no collection hook described elsewhere, so it is shown whole,
 * with the hooks that read it.
 */
export function describeStores(files: Record<string, string>): string {
  return Object.entries(files)
    .filter(([p]) => p.startsWith("stores/") && /\.tsx?$/.test(p))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, code]) => {
      const store = /export const (\w+)\s*=/.exec(code)?.[1] ?? "?"
      const state = /type State = \{([\s\S]*?)\n\}/.exec(code)?.[1] ?? ""
      const fields = [...state.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1])
      const module = `@/${path.replace(/\.tsx?$/, "")}`
      const line = `- ${path}: ${store}${fields.length ? ` { ${fields.join(", ")} }` : ""} (import { ${store} } from "${module}")`
      if (fields.length) return line
      const readers = Object.keys(files).filter((p) => p.startsWith("hooks/") && importsOf(files[p]).includes(module)).sort()
      return `${line}${readers.length ? `, which screens read through ${readers.join(", ")}` : ""}. Its code:\n${code.trim().slice(0, MAX_STORE_CHARS)}`
    })
    .join("\n")
}

// One part keeps the prompt small; the first kit line in the layout is the one nearest the top of the screen.
const MAX_KIT_PARTS = 1
const MAX_KIT_PART_LINES = 70

/**
 * The source of the kit components that drew text in a screen's layout outline (the lines that name a kit/ file), so
 * the coder can see why something sits where it does and, if props can't change it, build its own version.
 */
export function kitPartsBehind(layout: string, ws: Workspace): string {
  const lines = (ws.files["kit/index.tsx"] ?? "").split("\n")
  const parts = new Map<string, string>()
  for (const m of layout.matchAll(/\(kit\/index\.tsx:(\d+)\)/g)) {
    let start = Number(m[1]) - 1
    while (start >= 0 && !/^(export )?function \w+/.test(lines[start] ?? "")) start--
    if (start < 0) continue
    const name = /function (\w+)/.exec(lines[start])![1]
    if (parts.has(name)) continue
    let end = start + 1
    while (end < lines.length && lines[end] !== "}") end++
    parts.set(name, lines.slice(start, Math.min(end + 1, start + MAX_KIT_PART_LINES)).join("\n"))
    if (parts.size === MAX_KIT_PARTS) break
  }
  return [...parts.values()].join("\n\n")
}

/** Line numbers move when anything above them is edited (even a comment), so they are not part of what the person sees. */
const withoutLineNumbers = (layout: string) => layout.replace(/:\d+\)/g, ")")

export const sameLayout = (a: string, b: string) => withoutLineNumbers(a) === withoutLineNumbers(b)

/**
 * Whether a screen's outline was taken without the records it lists: nobody is signed in there, so a list of "my"
 * things is drawn empty. Redesigned rows then leave the outline as it was, which says nothing about the change.
 */
export function recordsHidden(ws: Workspace, screenPath: string, layout: string): boolean {
  const collections = (ws.manifest as AppManifest | undefined)?.collections ?? {}
  const hooks = [...(ws.files[screenPath] ?? "").matchAll(/["']@\/hooks\/use(\w+)["']/g)].map((m) => m[1].toLowerCase())
  const texts = Object.entries(collections)
    .filter(([name]) => hooks.includes(name.toLowerCase()))
    .flatMap(([, c]) => c.seed.flatMap((row) => Object.entries(c.fields).flatMap(([f, d]) => (d.type === "string" || d.type === "text" ? [row[f]] : []))))
    .filter((v): v is string => typeof v === "string" && v.trim().length > 2)
  return texts.length > 0 && !texts.some((t) => layout.includes(t.slice(0, 20)))
}

/** The lines a change added to a file. */
function addedLines(before: Workspace, after: Workspace, path: string): string[] {
  const was = new Set((before.files[path] ?? "").split("\n").map((l) => l.trim()))
  return (after.files[path] ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !was.has(l))
}

/**
 * Whether a change is to live data the outline is drawn without: the render has no network, so a corrected forecast
 * leaves the screen as it was. A restyle of the same screen (no hook touched) is still judged by the outline.
 */
export function liveDataHidden(before: Workspace, after: Workspace, changed: string[], screenPath: string): boolean {
  const near = [...selectFiles(after, [screenPath]).map((f) => f.path), ...changed]
  if (!near.some((p) => p.startsWith("hooks/") && /\bfetch\(/.test(after.files[p] ?? ""))) return false
  return changed.some((p) => p.startsWith("hooks/") || addedLines(before, after, p).some((l) => /\buse[A-Z]\w*\(/.test(l)))
}

const MAX_EVIDENCE_LINES = 40

/** What a change did, in lines a model can compare with a claim: the layout lines that are new or different, and the lines each changed file gained. */
export function changeEvidence(before: Workspace, after: Workspace, changed: string[], layoutBefore: string, layoutAfter: string, rules: { before: string; after: string }): string {
  const old = new Set(withoutLineNumbers(layoutBefore).split("\n"))
  const layout = layoutAfter.split("\n").filter((l) => !old.has(withoutLineNumbers(l)))
  const files = changed.map((path) => `${path}${after.files[path] === undefined ? " (deleted)" : ""}:\n${addedLines(before, after, path).slice(0, MAX_EVIDENCE_LINES).map((l) => `+ ${l}`).join("\n")}`)
  return `Layout lines that are new or different:\n${layout.slice(0, MAX_EVIDENCE_LINES).join("\n") || "(none)"}\n\nLines added to files:\n${files.join("\n\n") || "(none)"}${rules.before === rules.after ? "" : `\n\nWho may do what with the records was changed, which takes effect at once and shows in no file or layout. Before:\n${rules.before || "everyone may do everything"}\nNow:\n${rules.after || "everyone may do everything"}`}`
}

// Words that are only sometimes about looks count in a phrase that is: not "the space station" or "the right time".
const LOOK_PHRASES = /\b(?:(?:more|less|extra|empty|white|blank|much|no) space|space (?:between|around|above|below|under)|(?:to|on|at) the (?:left|right)|(?:left|right)[- ](?:side|hand|corner|align\w*)|(?:move|shift|push|align)\b.{0,40}\b(?:left|right)|(?:too|so|very) (?:close|far))\b/i
const LOOK_WORDS = /\b(bigger|larger|smaller|size|font|bold|thin|text|title|heading|label|color|colour|dark|light|bright|margin|padding|spacing|gap|align\w*|center\w*|middle|edge|wide|narrow|tall|short|height|width|image|picture|photo|icon|button|look\w*|cramped|crowded|squished|stand out|prominent|visible|overlap\w*|cut off|hidden)\b/i

/** Whether a request is about how something looks, so a change that leaves the layout identical is a likely miss rather than a legitimate non-visual edit. */
export const asksAboutLook = (request: string) => LOOK_WORDS.test(request) || LOOK_PHRASES.test(request)

/** Whether a request may be about the bottom tab bar itself, which no screen file draws. */
export const mentionsTabBar = (request: string) => /\b(?:tab ?bars?|(?:bottom|active|selected) (?:tabs?|bar|nav\w*|menu)|nav(?:igation)? ?bar)\b/i.test(request)
