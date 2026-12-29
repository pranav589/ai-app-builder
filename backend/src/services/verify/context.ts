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
    if (ws.files[target] === undefined) continue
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

/** App files a reply names that weren't in its prompt: the model is asking to see them, and only we can show them. */
export const filesAskedFor = (ws: Workspace, shown: { path: string }[], reply: string): string[] =>
  Object.keys(ws.files).filter((p) => isAppOwned(p) && reply.includes(p) && !shown.some((f) => f.path === p))

/**
 * One line per store in the app: its path, exported store and state fields. An edit only gets the stores its target
 * files import, so without this a hook that should read another collection's store (or a hook importing the wrong
 * one) can't see the right one exists, and the model asks or writes a duplicate.
 */
export function describeStores(files: Record<string, string>): string {
  return Object.entries(files)
    .filter(([p]) => p.startsWith("stores/") && /\.tsx?$/.test(p))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, code]) => {
      const store = /export const (\w+)\s*=/.exec(code)?.[1] ?? "?"
      const state = /type State = \{([\s\S]*?)\n\}/.exec(code)?.[1] ?? ""
      const fields = [...state.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1])
      return `- ${path}: ${store}${fields.length ? ` { ${fields.join(", ")} }` : ""} (import { ${store} } from "@/${path.replace(/\.tsx?$/, "")}")`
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

const MAX_EVIDENCE_LINES = 40

/** What a change did, in lines a model can compare with a claim: the layout lines that are new or different, and the lines each changed file gained. */
export function changeEvidence(before: Workspace, after: Workspace, changed: string[], layoutBefore: string, layoutAfter: string, rules: { before: string; after: string }): string {
  const old = new Set(withoutLineNumbers(layoutBefore).split("\n"))
  const layout = layoutAfter.split("\n").filter((l) => !old.has(withoutLineNumbers(l)))
  const files = changed.map((path) => {
    const was = new Set((before.files[path] ?? "").split("\n").map((l) => l.trim()))
    const added = (after.files[path] ?? "").split("\n").filter((l) => l.trim() && !was.has(l.trim()))
    return `${path}${after.files[path] === undefined ? " (deleted)" : ""}:\n${added.slice(0, MAX_EVIDENCE_LINES).map((l) => `+ ${l.trim()}`).join("\n")}`
  })
  return `Layout lines that are new or different:\n${layout.slice(0, MAX_EVIDENCE_LINES).join("\n") || "(none)"}\n\nLines added to files:\n${files.join("\n\n") || "(none)"}${rules.before === rules.after ? "" : `\n\nWho may do what with the records was changed, which takes effect at once and shows in no file or layout. Before:\n${rules.before || "everyone may do everything"}\nNow:\n${rules.after || "everyone may do everything"}`}`
}

const LOOK_WORDS = /\b(bigger|larger|smaller|size|font|bold|thin|text|title|heading|label|color|colour|dark|light|bright|margin|padding|spacing|space|gap|align\w*|center\w*|middle|left|right|edge|wide|narrow|tall|short|height|width|image|picture|photo|icon|button|look\w*|cramped|crowded|squished|close|far|stand out|prominent|visible|overlap\w*|cut off|hidden)\b/i

/** Whether a request is about how something looks, so a change that leaves the layout identical is a likely miss rather than a legitimate non-visual edit. */
export const asksAboutLook = (request: string) => LOOK_WORDS.test(request)
