import { createHash } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"

const inserted: Record<string, unknown>[] = []
const selectRows = vi.fn<() => Promise<unknown[]>>()
const deleteWhere = vi.fn(async () => undefined)

vi.mock("@/db", async () => ({
  userSessions: (await import("../../../../db/schema")).userSessions,
  db: {
    insert: () => ({ values: async (v: Record<string, unknown>) => void inserted.push(v) }),
    delete: () => ({ where: deleteWhere }),
    select: () => ({ from: () => ({ where: () => ({ limit: () => selectRows() }) }) }),
  },
}))

const { endSession, endUserSessions, findSessionUser, startSession } = await import("../sessions")

beforeEach(() => {
  inserted.length = 0
  selectRows.mockReset()
  deleteWhere.mockClear()
})

describe("sessions", () => {
  it("stores only the hash of the token it returns", async () => {
    const token = await startSession({ id: "u1", email: "a@b.c", name: "Ada" })

    expect(token.length).toBeGreaterThanOrEqual(43)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].tokenHash).toBe(createHash("sha256").update(token).digest("hex"))
    expect(JSON.stringify(inserted[0])).not.toContain(token)
    expect(inserted[0]).toMatchObject({ userId: "u1", email: "a@b.c", name: "Ada" })
  })

  it("gives every session a different token and an expiry in the future", async () => {
    const a = await startSession({ id: "u1", email: "a@b.c" })
    const b = await startSession({ id: "u1", email: "a@b.c" })

    expect(a).not.toBe(b)
    expect((inserted[0].expiresAt as Date).getTime()).toBeGreaterThan(Date.now())
  })

  it("drops that user's expired sessions when a new one starts", async () => {
    await startSession({ id: "u1", email: "a@b.c" })
    expect(deleteWhere).toHaveBeenCalledOnce()
  })

  it("finds the user for a live session and null for an unknown or expired one", async () => {
    selectRows.mockResolvedValueOnce([{ id: "u1", email: "a@b.c", name: "Ada" }])
    expect(await findSessionUser("tok")).toEqual({ id: "u1", email: "a@b.c", name: "Ada" })

    selectRows.mockResolvedValueOnce([])
    expect(await findSessionUser("tok")).toBeNull()
  })

  it("ends a session by deleting its row", async () => {
    await endSession("tok")
    expect(deleteWhere).toHaveBeenCalledOnce()
  })

  it("ends every session of a user in one delete, for a password reset", async () => {
    await endUserSessions("u1")
    expect(deleteWhere).toHaveBeenCalledOnce()
  })
})
