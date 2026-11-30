import { beforeEach, describe, expect, it, vi } from "vitest"

const post = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api-client", () => ({
  apiClient: { post },
  getApiErrorData: (e: { data?: unknown }) => e?.data,
  isApiNetworkError: () => false,
}))

import { LocalBackend } from "../local-backend"
import { ServerBackend } from "../server-backend"

beforeEach(() => {
  post.mockReset()
})

describe("ServerBackend.db.query", () => {
  it("sends the request as a query op for the collection, through the same preview route as every other call", async () => {
    post.mockResolvedValue({ data: { result: { items: [{ id: "r1" }], nextCursor: "c1" } } })
    const page = await new ServerBackend("p1", "cloudhike").db.query("posts", { where: { author: "u1" }, limit: 5, expand: ["author"] })
    expect(page).toEqual({ items: [{ id: "r1" }], nextCursor: "c1" })
    expect(post.mock.calls[0][0]).toBe("/api/projects/p1/backend/data")
    expect(post.mock.calls[0][1]).toEqual({ op: "query", where: { author: "u1" }, limit: 5, expand: ["author"], collection: "posts" })
  })

  it("answers the server's message when the query is refused", async () => {
    post.mockImplementation(async () => {
      throw { data: { error: "Sort by createdAt, updatedAt, or a number or date field." } }
    })
    await expect(new ServerBackend("p1", "cloudhike").db.query("posts", { sort: [{ field: "text" }] })).rejects.toThrow("Sort by")
  })
})

describe("LocalBackend.db.query", () => {
  it("says a query needs a connected backend instead of pretending", async () => {
    await expect(new LocalBackend("p1").db.query()).rejects.toThrow("connected backend")
  })
})
