import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({ getCurrentUser: vi.fn(), owned: { id: "p1" } as unknown, doc: {} as unknown, backend: null as unknown, people: vi.fn(), give: vi.fn(), take: vi.fn() }))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), getProjectStatusForUser: async () => m.owned }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ previewScreens: m.doc }] }) }) }) },
}))
vi.mock("../../services/app-backend/app-backend", async (orig) => ({ ...(await orig<typeof import("../../services/app-backend/app-backend")>()), getBackend: async () => m.backend }))
vi.mock("../../services/app-backend/supabase/role-people", () => ({ rolePeople: m.people, giveRole: m.give, takeRole: m.take }))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }
const doc = (backend: object) => ({ v: 2, screens: [], backend: { provider: "supabase", ...backend }, data: { collections: [], settings: {}, user: { name: "", email: "" }, hash: "", roles: { cook: { label: "Cook", join: "given" }, driver: { label: "Driver", join: "self" } } } })
const row = { provider: "supabase", status: "ready" }
const asha = { id: "a", name: "Asha", email: "asha@example.com", self: false }

beforeEach(() => {
  vi.clearAllMocks()
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
  m.owned = { id: "p1" }
  m.doc = doc({ direct: true })
  m.backend = row
  m.people.mockResolvedValue([{ role: "cook", ...asha }, { role: "gone", ...asha }])
})

describe("people", () => {
  it("lists each role and who has it", async () => {
    const res = await request(app).get("/api/projects/p1/people").set(auth)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      backend: "ready",
      provider: "Supabase",
      roles: [
        { name: "cook", label: "Cook", joining: "given by you", people: [asha] },
        { name: "driver", label: "Driver", joining: "anyone can choose it in the app", people: [] },
      ],
    })
  })

  it("asks no database while the app has no backend of its own", async () => {
    m.backend = null
    expect((await request(app).get("/api/projects/p1/people").set(auth)).body.backend).toBe("none")
    m.backend = row
    m.doc = doc({})
    expect((await request(app).get("/api/projects/p1/people").set(auth)).body.backend).toBe("none")
    expect((await request(app).post("/api/projects/p1/people/cook").set(auth).send({ email: "a@b.c" })).status).toBe(409)
    expect(m.people).not.toHaveBeenCalled()
  })

  it("gives and takes a role, and answers with the new list", async () => {
    const given = await request(app).post("/api/projects/p1/people/cook").set(auth).send({ email: " asha@example.com " })
    expect(given.status).toBe(200)
    expect(m.give).toHaveBeenCalledWith("p1", row, "cook", "asha@example.com")
    expect(given.body.roles[0].people).toEqual([asha])
    expect((await request(app).delete("/api/projects/p1/people/cook/a").set(auth)).status).toBe(200)
    expect(m.take).toHaveBeenCalledWith("p1", row, "cook", "a")
  })

  it("refuses a role the app doesn't have, and something that is no email", async () => {
    expect((await request(app).post("/api/projects/p1/people/chef").set(auth).send({ email: "a@b.c" })).status).toBe(404)
    expect((await request(app).post("/api/projects/p1/people/cook").set(auth).send({ email: "asha" })).status).toBe(400)
    expect((await request(app).post("/api/projects/p1/people/cook").set(auth).send({})).status).toBe(400)
    expect(m.give).not.toHaveBeenCalled()
  })

  it("is only for the project's owner", async () => {
    m.owned = null
    expect((await request(app).get("/api/projects/p1/people").set(auth)).status).toBe(404)
    expect((await request(app).post("/api/projects/p1/people/cook").set(auth).send({ email: "a@b.c" })).status).toBe(404)
    expect(m.give).not.toHaveBeenCalled()
  })
})
