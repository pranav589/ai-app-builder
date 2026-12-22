// The Android emulator side of the parity check: runs a project's export in Expo Go and reports where its text and
// labelled controls are on screen. Uses adb for everything, so it needs the emulator booted and `npm run device:deps` run.
import { execFile, spawn, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { promisify } from "node:util"

import type { DeviceProfile } from "@app/shared/preview/devices"
import { METRO_PORT } from "../src/services/device/export"

const run = promisify(execFile)
const SDK = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? path.join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk")
const ADB = path.join(SDK, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb")

export const adb = async (...args: string[]) => (await run(ADB, args, { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" })).stdout

export type Box = { label: string; x: number; y: number; w: number; h: number }

/** The attached emulator's screen as a preview profile: dp sizes, and the bars the system reports. */
export async function emulatorProfile(): Promise<DeviceProfile> {
  const [size, density, windows] = await Promise.all([adb("shell", "wm", "size"), adb("shell", "wm", "density"), adb("shell", "dumpsys", "window")])
  const [pxW, pxH] = (/Physical size: (\d+)x(\d+)/.exec(size) ?? []).slice(1).map(Number)
  const dpi = Number(/Physical density: (\d+)/.exec(density)?.[1])
  if (!pxW || !pxH || !dpi) throw new Error("No emulator is attached (adb devices shows none)")
  const scale = dpi / 160
  const bar = (type: string) => {
    const m = new RegExp(`type=${type} frame=\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\] visible=true`).exec(windows)
    return m ? Math.round((Number(m[4]) - Number(m[2])) / scale) : 0
  }
  const nav = bar("navigationBars")
  return { id: "emulator", label: "Emulator", platform: "android", width: Math.round(pxW / scale), height: Math.round(pxH / scale), insets: { top: bar("statusBars"), bottom: nav }, homeIndicator: nav <= 32 }
}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#10;/g, "\n").replace(/&amp;/g, "&")

/** Every node with text or a content description on screen, in dp. */
export async function screenBoxes(dpi: number): Promise<Box[]> {
  await adb("shell", "uiautomator", "dump", "/sdcard/parity.xml")
  const xml = await adb("exec-out", "cat", "/sdcard/parity.xml")
  const scale = dpi / 160
  const out: Box[] = []
  for (const node of xml.matchAll(/<node [^>]*>/g)) {
    const attr = (name: string) => decode(new RegExp(`${name}="([^"]*)"`).exec(node[0])?.[1] ?? "")
    const label = (attr("text") || attr("content-desc")).trim()
    const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node[0])
    if (!label || !b) continue
    const [l, t, r, bt] = b.slice(1).map((v) => Number(v) / scale)
    out.push({ label, x: l, y: t, w: r - l, h: bt - t })
  }
  return out
}

export const screenshot = async (file: string) => {
  const { writeFile } = await import("node:fs/promises")
  const png = await run(ADB, ["exec-out", "screencap", "-p"], { maxBuffer: 64 * 1024 * 1024, encoding: "buffer" })
  await writeFile(file, png.stdout)
}

/** Starts Metro on the exported project and opens it in a fresh Expo Go, which Expo installs on the emulator if it is the wrong version. Returns the process to stop. */
export async function openInExpoGo(dir: string, log: (line: string) => void): Promise<ChildProcess> {
  if (!existsSync(path.join(dir, "node_modules"))) throw new Error(`${dir} has no node_modules; run npm run device:deps`)
  // A running Expo Go would keep the last session (its bundle, its scroll position) instead of opening this one.
  await adb("shell", "am", "force-stop", "host.exp.exponent")
  const env = { ...process.env }
  delete env.CI
  const child = spawn("npx", ["expo", "start", "--port", String(METRO_PORT), "--android"], { cwd: dir, env, shell: process.platform === "win32" })
  let ready!: () => void
  let failed!: (e: Error) => void
  const done = new Promise<void>((res, rej) => ((ready = res), (failed = rej)))
  const onData = (d: Buffer) => {
    for (const line of d.toString().split("\n")) {
      if (line.trim()) log(line.trim())
      if (/Logs for your project/.test(line)) ready()
    }
  }
  child.stdout.on("data", onData)
  child.stderr.on("data", onData)
  child.on("exit", (code) => failed(new Error(`expo start stopped (${code})`)))
  await done
  return child
}

/** Stops Metro and what it started: on Windows the shell wrapper's own kill leaves Metro running. */
export function stopMetro(child: ChildProcess) {
  if (process.platform === "win32" && child.pid) void run("taskkill", ["/PID", String(child.pid), "/T", "/F"]).catch(() => {})
  else child.kill()
}
