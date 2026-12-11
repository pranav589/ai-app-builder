import os from "node:os"
import { afterEach, describe, expect, it, vi } from "vitest"

import { lanIPv4 } from "../lan"

const iface = (address: string, internal = false) => ({ family: "IPv4", address, internal }) as os.NetworkInterfaceInfo
const withInterfaces = (map: Record<string, os.NetworkInterfaceInfo[]>) => vi.spyOn(os, "networkInterfaces").mockReturnValue(map as never)

afterEach(() => vi.restoreAllMocks())

describe("lanIPv4", () => {
  it("skips the WSL adapter that Windows lists before the Wi-Fi one", () => {
    withInterfaces({ "vEthernet (WSL (Hyper-V firewall))": [iface("172.29.128.1")], "Wi-Fi": [iface("192.168.29.78")], "Loopback Pseudo-Interface 1": [iface("127.0.0.1", true)] })
    expect(lanIPv4()).toBe("192.168.29.78")
  })

  it("skips Docker and VPN adapters on other systems", () => {
    withInterfaces({ docker0: [iface("172.17.0.1")], tailscale0: [iface("100.64.0.2")], eth0: [iface("10.0.0.5")] })
    expect(lanIPv4()).toBe("10.0.0.5")
  })

  it("falls back to a virtual adapter when it is all there is, and to null with none", () => {
    withInterfaces({ "vEthernet (Default Switch)": [iface("172.20.0.1")] })
    expect(lanIPv4()).toBe("172.20.0.1")
    withInterfaces({ lo: [iface("127.0.0.1", true)] })
    expect(lanIPv4()).toBeNull()
  })
})
