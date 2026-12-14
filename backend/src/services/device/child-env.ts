import type { ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"

import { METRO_CACHE_DIR } from "./export"

// The environment for the Expo/Metro processes that build a project's generated code. They need a working Node and
// OS environment, not this server's secrets (database URL, LLM and S3 keys, encryption key, tokens), so those aren't
// passed on: the child gets this list plus Expo's own EXPO_* settings.
const PASS = new Set([
  "PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "COMSPEC", "ComSpec",
  "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR",
  "LANG", "LC_ALL", "TZ", "NODE_ENV",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
])

// Credentials Expo reads from the environment; the platform uses each user's own token instead.
const EXPO_SECRETS = new Set(["EXPO_TOKEN", "EXPO_APPLE_PASSWORD", "EXPO_ASC_API_KEY_PATH"])

// Metro otherwise starts a transform worker per CPU core and keeps each one's memory: a live Metro held 2.1 GB on a
// 12-core machine with the default and 0.27 GB with 2 workers, at about the same speed (measured 2026-12-09).
export const METRO_WORKERS = Math.max(1, Number(process.env.DEVICE_METRO_WORKERS) || 2)

export function expoChildEnv(source: NodeJS.ProcessEnv = process.env, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue
    if (PASS.has(key) || (key.startsWith("EXPO_") && !EXPO_SECRETS.has(key))) env[key] = value
  }
  return { EXPO_METRO_CACHE_OUTPUT_DIR: METRO_CACHE_DIR, ...env, ...extra }
}

/**
 * Metro and exports yield CPU to the API, so other users' requests stay quick while one bundles; and on Linux they are
 * what the kernel kills first when memory runs out, never the API (whose death would drop every user's runs). Their
 * own workers inherit both. Raising oom_score_adj needs no privileges.
 */
export function deprioritize(child: ChildProcess) {
  if (!child.pid) return
  try {
    os.setPriority(child.pid, 10)
  } catch {
    // Not allowed here; it only costs responsiveness.
  }
  if (process.platform === "linux") fs.writeFile(`/proc/${child.pid}/oom_score_adj`, "800", () => {})
}
