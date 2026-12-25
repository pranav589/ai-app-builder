// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { NativePackageRequestEntry } from "@app/shared/api-types"

const state = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock("@/hooks/use-native-releases", () => ({ useNativeReleases: () => state.value }))

import { NativePackages } from "../admin/native-packages"

const entry = (over: Partial<NativePackageRequestEntry>): NativePackageRequestEntry => ({
  name: "toastify-react-native",
  version: "7.0.0",
  status: "pending",
  reasons: ["only 400 weekly downloads"],
  requestCount: 3,
  since: null,
  firstRequestedAt: "2026-12-01T00:00:00Z",
  lastRequestedAt: "2026-12-02T00:00:00Z",
  ...over,
})

const idle = { isPending: false, error: null, data: undefined, mutate: vi.fn() }

beforeEach(() => {
  state.value = { requests: [], loading: false, forbidden: false, decide: idle, dispatch: idle }
})

describe("NativePackages", () => {
  it("tells anyone but an admin the page isn't theirs", () => {
    state.value = { ...state.value, forbidden: true }
    expect(renderToStaticMarkup(<NativePackages />)).toContain("for Tendril admins")
  })

  it("shows why a package waits and offers a decision on it", () => {
    state.value = { ...state.value, requests: [entry({})] }
    const html = renderToStaticMarkup(<NativePackages />)
    expect(html).toContain("toastify-react-native")
    expect(html).toContain("only 400 weekly downloads")
    expect(html).toContain("Approve")
    expect(html).toContain("Reject")
  })

  it("offers no decision on a package already in a build, and counts the approved ones for Build now", () => {
    state.value = { ...state.value, requests: [entry({ name: "a", status: "building", since: 6 }), entry({ name: "b", status: "approved", reasons: [] }), entry({ name: "c", status: "approved", reasons: [] })] }
    const html = renderToStaticMarkup(<NativePackages />)
    expect(html).toContain("Build now (2)")
    expect(html).toContain("Tendril app 6")
    expect(html).not.toContain(">Approve<")
  })
})
