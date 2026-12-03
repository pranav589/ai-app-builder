import { describe, expect, it, vi } from "vitest"
import request from "supertest"

vi.mock("../../services/projects/projects.service", () => ({
  listPublicProjects: vi.fn(async () => [
    {
      id: "p1",
      name: "App 1",
      tagline: null,
      themeColor: null,
      previewScreens: { screens: [] },
      publicSlug: "app-1",
      isTemplate: false,
    },
  ]),
  getPublicProjectBySlug: vi.fn(async (slug: string) => {
    if (slug === "demo-app") {
      return {
        id: "p1",
        name: "Demo App",
        themeColor: "#000",
        previewScreens: { screens: [] },
      }
    }
    return null
  }),
}))

const remixPublicProject = vi.hoisted(() => vi.fn())
vi.mock("../../services/projects/remix", () => ({ remixPublicProject }))
vi.mock("../../middleware/requireUser", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requireUser: (req: { headers: Record<string, string>; user?: { id: string } }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers["x-test-user"]) return res.status(401).json({ error: "Unauthorized" })
    req.user = { id: req.headers["x-test-user"] }
    next()
  },
}))

import { app } from "../../index"

describe("Public Controller", () => {
  it("GET /api/public/projects responds without authentication", async () => {
    const res = await request(app).get("/api/public/projects")
    expect(res.status).toBe(200)
    expect(Array.isArray(res.body.projects)).toBe(true)
    expect(res.body.projects.length).toBe(1)
  })

  it("GET /api/public/projects/:slug returns 404 for unknown slug", async () => {
    const res = await request(app).get("/api/public/projects/non-existent-slug-xyz")
    expect(res.status).toBe(404)
    expect(res.body.error).toBeDefined()
  })

  it("GET /api/public/projects/:slug returns project for known slug", async () => {
    const res = await request(app).get("/api/public/projects/demo-app")
    expect(res.status).toBe(200)
    expect(res.body.name).toBe("Demo App")
  })

  it("POST /api/public/projects/:slug/remix rejects unauthenticated request", async () => {
    const res = await request(app).post("/api/public/projects/demo-app/remix")
    expect(res.status).toBe(401)
    expect(remixPublicProject).not.toHaveBeenCalled()
  })

  it("POST /api/public/projects/:slug/remix returns the new project id", async () => {
    remixPublicProject.mockResolvedValueOnce({ projectId: "proj-new" })
    const res = await request(app).post("/api/public/projects/demo-app/remix").set("x-test-user", "u1")
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ projectId: "proj-new" })
    expect(remixPublicProject).toHaveBeenCalledWith("demo-app", "u1")
  })

  it("POST /api/public/projects/:slug/remix returns 404 for a private or unknown app", async () => {
    remixPublicProject.mockResolvedValueOnce(null)
    const res = await request(app).post("/api/public/projects/nope/remix").set("x-test-user", "u1")
    expect(res.status).toBe(404)
  })
})
