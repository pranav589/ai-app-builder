import { describe, expect, it, vi } from "vitest"

vi.mock("@/db", () => ({ db: {}, projectGithubLinks: {}, projects: {} }))
vi.mock("../../github/connect", () => ({ getAccess: vi.fn(), markRevoked: vi.fn() }))
vi.mock("../expo-connect", () => ({ getAccess: vi.fn() }))
vi.mock("../../app-project/zip-export", () => ({ assertProjectBuilt: vi.fn() }))

const { runPublishAndMapErrors } = await import("../publish-context")
const { RemoteDivergedError } = await import("../../github/push")

describe("runPublishAndMapErrors", () => {
  it("tells the creator to pull or overwrite when the repo has edits a publish would overwrite", async () => {
    const rejected = runPublishAndMapErrors("u1", async () => {
      throw new RemoteDivergedError(["app/home.tsx"])
    })
    await expect(rejected).rejects.toMatchObject({ status: 409, code: "remote_diverged", message: expect.stringContaining("app/home.tsx") })
    await expect(rejected).rejects.toMatchObject({ message: expect.stringContaining("Push to GitHub") })
  })
})
