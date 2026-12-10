const IDENT = /[A-Za-z_$][\w$]*/
// Names every stack has that say nothing about where the app's own code is.
const NOISE = new Set(["anonymous", "global", "eval", "apply", "call", "bind", "forEach", "map", "setTimeout", "setInterval", "promiseReactionJob", "tryCallOne"])

/** What the error text and stack name that could also appear in the app's own source, strongest first. */
function clues(message: string, stack: string | null): { text: string; weight: number }[] {
  const out: { text: string; weight: number }[] = []
  // A message thrown from a string literal is found verbatim in the file that threw it.
  const whole = message.replace(/^Error:\s*/, "").trim()
  if (whole.length >= 8 && whole.length <= 120) out.push({ text: whole, weight: 4 })
  for (const m of message.matchAll(/['"`]([^'"`]{3,60})['"`]/g)) if (IDENT.test(m[1]!)) out.push({ text: m[1]!, weight: 3 })
  for (const m of message.matchAll(/([A-Za-z_$][\w$]*) is not (?:a function|defined|a constructor)/g)) out.push({ text: m[1]!, weight: 3 })
  for (const m of (stack ?? "").matchAll(/\bat\s+([A-Za-z_$][\w$]*)/g)) if (!NOISE.has(m[1]!)) out.push({ text: m[1]!, weight: 1 })
  return out
}

/**
 * The app file an error most likely came from. A phone's stack points into the bundle, not at files, so this
 * looks for what the error mentions in each file's source instead; null when nothing matches.
 */
export function locateErrorFile(files: Record<string, string>, message: string, stack: string | null): string | null {
  const found = clues(message, stack)
  let best: { path: string; score: number } | null = null
  for (const [path, code] of Object.entries(files)) {
    if (!/\.(tsx?|jsx?)$/.test(path)) continue
    const score = found.reduce((sum, c) => sum + (code.includes(c.text) ? c.weight : 0), 0)
    if (score > 0 && (!best || score > best.score)) best = { path, score }
  }
  return best?.path ?? null
}
