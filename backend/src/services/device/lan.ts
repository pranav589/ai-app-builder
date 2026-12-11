import os from "node:os"

// Adapters a phone on the same Wi-Fi can never reach (WSL and Hyper-V switches, Docker, VMs, VPN tunnels). On Windows
// the WSL one is often listed before the real adapter, and a manifest pointing at it fails on the phone with
// "Failed to download remote update".
const VIRTUAL_ADAPTER = /vEthernet|WSL|Hyper-V|Docker|VirtualBox|VMware|vboxnet|veth|br-|virbr|Tailscale|ZeroTier|VPN|TAP|TUN|utun/i

/** The machine's own LAN address, not Metro's idea of one: a phone on the same Wi-Fi reaches the computer at this address, whatever host Metro thinks it's bound to. */
export function lanIPv4(): string | null {
  const found: { name: string; address: string }[] = []
  for (const [name, ifaces] of Object.entries(os.networkInterfaces())) {
    for (const i of ifaces ?? []) if (i.family === "IPv4" && !i.internal) found.push({ name, address: i.address })
  }
  // A machine with only virtual adapters still gets one back, rather than "localhost".
  return (found.find((f) => !VIRTUAL_ADAPTER.test(f.name)) ?? found[0])?.address ?? null
}

/**
 * lanIPv4(), retried for just over a second: a Wi-Fi adapter can briefly report no
 * non-internal IPv4 address during a reconnect or DHCP renewal, and a null caught at
 * that instant would point a built app at "localhost", which is silently unreachable
 * from a phone. Resolves on the first attempt once the adapter is up.
 */
export async function lanIPv4Stable(attempts = 6, delayMs = 200): Promise<string | null> {
  for (let i = 0; i < attempts; i++) {
    const ip = lanIPv4()
    if (ip) return ip
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs))
  }
  return null
}
