// npm, run without a shell: arguments are never parsed by one, so a package name can't become a command. Runs npm's own
// script with this process's node because npm.cmd can't be started without a shell on Windows.

import { execFile } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

function npmCli(): string {
  const bin = path.dirname(process.execPath)
  const found = [path.join(bin, "node_modules", "npm", "bin", "npm-cli.js"), path.join(bin, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")].find((p) => fs.existsSync(p))
  if (!found) throw new Error("npm was not found next to node.")
  return found
}

/** Only what npm needs: no API keys or database URLs of this server reach it. */
const ENV_KEYS = ["PATH", "Path", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "SystemRoot"]
const npmEnv = () => Object.fromEntries(ENV_KEYS.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])))

export function runNpm(args: string[], opts: { cwd: string; timeoutMs: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [npmCli(), ...args], { cwd: opts.cwd, timeout: opts.timeoutMs, maxBuffer: 8 * 1024 * 1024, env: npmEnv() }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split(/\r?\n/).slice(-3).join(" ")))
      else resolve(stdout)
    })
  })
}

/** The exact version a request resolves to, or null when the registry has none. */
export async function resolveVersion(name: string, range: string, cwd: string): Promise<string | null> {
  try {
    const out = await runNpm(["view", `${name}@${range}`, "version", "--json"], { cwd, timeoutMs: 30_000 })
    const parsed = JSON.parse(out) as string | string[]
    return Array.isArray(parsed) ? (parsed.at(-1) ?? null) : parsed
  } catch {
    return null
  }
}

/** Installs (and records in the cache's package.json, or the next install would prune it) without running any package script, and without the peers (React and React Native come from the app). */
export const installPackages = (cwd: string, specs: string[]) =>
  runNpm(["install", ...specs, "--ignore-scripts", "--legacy-peer-deps", "--no-audit", "--no-fund", "--omit=dev"], { cwd, timeoutMs: 120_000 })
