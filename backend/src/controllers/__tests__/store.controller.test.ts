import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({
  getProjectStatusForUser: vi.fn(),
  getStoreSettings: vi.fn(),
  updateStoreSettings: vi.fn(),
  saveStoreImage: vi.fn(),
}))

vi.mock("../../services/current-user", async (orig) => ({
  ...(await orig<typeof import("../../services/current-user")>()),
  getCurrentUser: vi.fn().mockResolvedValue({ id: "u1", email: "a@b.c" }),
}))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), getProjectStatusForUser: m.getProjectStatusForUser }))
vi.mock("../../services/store/store-settings.service", async (orig) => ({
  ...(await orig<typeof import("../../services/store/store-settings.service")>()),
  getStoreSettings: m.getStoreSettings,
  updateStoreSettings: m.updateStoreSettings,
  saveStoreImage: m.saveStoreImage,
}))

const { app } = await import("../../index")
const auth = { Authorization: "Bearer token" }

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  m.getProjectStatusForUser.mockResolvedValue({ id: "p1", status: "ready", previewScreens: null })
  m.getStoreSettings.mockResolvedValue({ bundleId: "com.x.notes" })
})

describe("store settings routes", () => {
  it("need a signed-in user", async () => {
    expect((await request(app).get("/api/projects/p1/store-settings")).status).toBe(401)
  })

  it("404 for a project that isn't the caller's", async () => {
    m.getProjectStatusForUser.mockResolvedValueOnce(null)
    expect((await request(app).get("/api/projects/p1/store-settings").set(auth)).status).toBe(404)
  })

  it("GET returns the settings view", async () => {
    const res = await request(app).get("/api/projects/p1/store-settings").set(auth)
    expect(res.status).toBe(200)
    expect(res.body.bundleId).toBe("com.x.notes")
    expect(m.getStoreSettings).toHaveBeenCalledWith("p1", "u1")
  })

  it("PUT passes only string fields through", async () => {
    m.updateStoreSettings.mockResolvedValueOnce({ bundleId: "com.x.journal" })
    const res = await request(app).put("/api/projects/p1/store-settings").set(auth).send({ bundleId: "com.x.journal", displayName: 42 })
    expect(res.status).toBe(200)
    expect(m.updateStoreSettings).toHaveBeenCalledWith("p1", "u1", expect.objectContaining({ bundleId: "com.x.journal", displayName: undefined }))
  })

  it("an icon upload without a file is a 400", async () => {
    const res = await request(app).post("/api/projects/p1/store-settings/icon").set(auth)
    expect(res.status).toBe(400)
    expect(m.saveStoreImage).not.toHaveBeenCalled()
  })

  it("an icon upload hands the bytes to the service and returns its warning", async () => {
    m.saveStoreImage.mockResolvedValueOnce({ warning: "has alpha" })
    const res = await request(app).post("/api/projects/p1/store-settings/icon").set(auth).attach("file", Buffer.from("png-bytes"), "icon.png")
    expect(res.status).toBe(200)
    expect(res.body.warning).toBe("has alpha")
    expect(m.saveStoreImage).toHaveBeenCalledWith("p1", "icon", Buffer.from("png-bytes"))
  })
})
