import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"
import { MAX_ASSET_BYTES, MAX_ASSETS } from "@app/shared/project-rules"

const m = vi.hoisted(() => ({ getCurrentUser: vi.fn(), createProject: vi.fn() }))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("../../services/projects/create-project", async (orig) => ({ ...(await orig<typeof import("../../services/projects/create-project")>()), createProject: m.createProject }))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }

beforeEach(() => {
  vi.clearAllMocks()
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
  m.createProject.mockResolvedValue({ ok: true, projectId: "p1" })
})

// Memory storage holds every part before the controller's own checks run, so multer has to refuse an oversized request.
describe("POST /api/projects upload limits", () => {
  const post = () => request(app).post("/api/projects").set(auth).field("prompt", "A notes app")

  it("accepts the largest legal request", async () => {
    let req = post()
    for (let i = 0; i < MAX_ASSETS; i++) req = req.attach("assets", Buffer.from("x"), { filename: `a${i}.txt`, contentType: "text/plain" })
    const res = await req.attach("designDoc", Buffer.from("# Design"), { filename: "design.md", contentType: "text/markdown" })
    expect(res.status).toBe(200)
    expect(m.createProject).toHaveBeenCalledOnce()
  })

  it("refuses more files than a project can take, before anything reaches the controller", async () => {
    let req = post()
    for (let i = 0; i < MAX_ASSETS + 2; i++) req = req.attach("assets", Buffer.from("x"), { filename: `a${i}.txt`, contentType: "text/plain" })
    const res = await req
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: "Too many files attached." })
    expect(m.createProject).not.toHaveBeenCalled()
  })

  it("refuses a file over the size limit with 413", async () => {
    const res = await post().attach("assets", Buffer.alloc(MAX_ASSET_BYTES + 1), { filename: "big.txt", contentType: "text/plain" })
    expect(res.status).toBe(413)
    expect(res.body).toEqual({ error: "A file is too large." })
    expect(m.createProject).not.toHaveBeenCalled()
  })
})
