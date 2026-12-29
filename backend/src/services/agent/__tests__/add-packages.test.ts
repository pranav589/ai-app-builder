import { beforeEach, describe, expect, it, vi } from "vitest"

const addPackage = vi.hoisted(() => vi.fn())
const saveMessage = vi.hoisted(() => vi.fn(async (_id: string, m: { text: string }) => m))

vi.mock("@/lib/packages/packages.service", async (load) => ({ ...(await load<typeof import("@/lib/packages/packages.service")>()), addPackage }))
vi.mock("@/lib/native-releases/requests", () => ({ queueNativePackage: async () => undefined }))
vi.mock("@/lib/versions/store", () => ({ commitSnapshot: async () => ({ version: 2 }) }))
vi.mock("../history", () => ({ id: () => "msg-1", loadProject: async () => ({ previewScreens: { v: 2, screens: [] }, userId: "u1" }), saveMessage }))

const { addRequestedPackages } = await import("../add-packages")

const run = () => ({ projectId: "p1", emit: vi.fn() })

describe("addRequestedPackages", () => {
  beforeEach(() => vi.clearAllMocks())

  it("skips a package every app already has, without a word in the chat", async () => {
    const r = run()
    expect(await addRequestedPackages(r, "p1", ["expo-notifications", "expo-haptics@~58.0.8"])).toBe(false)
    expect(addPackage).not.toHaveBeenCalled()
    expect(saveMessage).not.toHaveBeenCalled()
    expect(r.emit).not.toHaveBeenCalled()
  })

  it("still tries one that isn't built in, and explains a failure", async () => {
    addPackage.mockResolvedValueOnce({ error: '"left-pad-x" was not found on npm.' })
    await addRequestedPackages(run(), "p1", ["left-pad-x"])
    expect(addPackage).toHaveBeenCalledWith("left-pad-x")
    expect(saveMessage.mock.calls[0][1].text).toContain("was not found on npm")
  })
})
