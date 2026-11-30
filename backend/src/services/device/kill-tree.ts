import { spawn, type ChildProcess } from "node:child_process"

export function killTree(child: ChildProcess) {
  // Metro spawns worker processes; on Windows child.kill() would leave them running.
  if (process.platform === "win32" && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true })
  else child.kill()
}
