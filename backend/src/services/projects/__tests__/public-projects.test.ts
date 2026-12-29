import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ rows: vi.fn(), docs: vi.fn() }))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), listPublicProjects: m.rows, getProjectDocs: m.docs }))

import { listPublicProjects } from "../projects.service"

const row = (id: string, updatedAt = 1) => ({ id, name: id, tagline: null, themeColor: null, publicSlug: `app-${id}`, isTemplate: false, updatedAt: new Date(updatedAt) })
const askedFor = () => m.docs.mock.calls.map(([ids]) => ids)

describe("listPublicProjects", () => {
  beforeEach(async () => {
    // The docs are kept for the life of the module: an empty gallery forgets the last test's.
    m.rows.mockReset().mockResolvedValueOnce([])
    await listPublicProjects()
    m.docs.mockReset().mockImplementation(async (ids: string[]) => new Map(ids.map((id) => [id, { v: 2, screens: [], name: id }])))
  })

  it("reads each app doc once while nothing changes", async () => {
    m.rows.mockResolvedValue([row("a"), row("b")])
    const first = await listPublicProjects()
    expect(await listPublicProjects()).toEqual(first)
    expect(first[0]).toEqual({ id: "a", name: "a", tagline: null, themeColor: null, publicSlug: "app-a", isTemplate: false, previewScreens: { v: 2, screens: [], name: "a" } })
    expect(askedFor()).toEqual([["a", "b"], []])
  })

  it("reads only the doc of a project that changed", async () => {
    m.rows.mockResolvedValueOnce([row("a"), row("b")]).mockResolvedValueOnce([row("b", 2), row("a")])
    await listPublicProjects()
    await listPublicProjects()
    expect(askedFor()).toEqual([["a", "b"], ["b"]])
  })

  it("drops a project as soon as it stops being public", async () => {
    m.rows.mockResolvedValueOnce([row("a"), row("b")]).mockResolvedValueOnce([row("b")])
    await listPublicProjects()
    expect((await listPublicProjects()).map((p) => p.id)).toEqual(["b"])
  })
})
