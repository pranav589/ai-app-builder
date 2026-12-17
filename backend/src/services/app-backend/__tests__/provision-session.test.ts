import { describe, expect, it, vi } from "vitest"
import { nothingWaived, withUsageContext } from "../../usage/context"

const project = { id: "p1", name: "Notes", previewScreens: null }

vi.mock("@/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [project] }) }) }),
    insert: () => ({ values: (v: { id: string; text: string }) => ({ returning: async () => [{ ...v, sender: "assistant", createdAt: new Date() }] }) }),
  },
  messages: {},
  projects: {},
}))
vi.mock("../app-backend", () => ({ backendInfo: () => undefined, getBackend: async () => undefined, saveBackend: async () => undefined, sealEnv: () => "", setDocBackend: async () => {} }))
const convertBackend = vi.fn()
vi.mock("@/lib/agent/backend-conversion", () => ({ convertBackend }))

const { runProvisionSession } = await import("../provision-session")

const connect = async () => {
  const waived = nothingWaived()
  await withUsageContext({ waived }, () =>
    runProvisionSession({
      providerId: "supabase",
      label: "Supabase",
      run: { emit: () => {} } as never,
      projectId: "p1",
      services: [],
      provider: { syncSchema: async () => {}, schemaHash: () => "" },
      setup: async () => ({ externalProjectId: "ref", externalProjectName: "Notes", env: {} }),
    })
  )
  return waived
}

describe("runProvisionSession billing", () => {
  it("doesn't bill a connection whose code rewrite crashed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    convertBackend.mockRejectedValueOnce(new Error("boom"))
    expect((await connect()).all).toBe(true)
  })

  it("leaves a rewrite that went through billable", async () => {
    convertBackend.mockResolvedValueOnce({ converted: true })
    expect((await connect()).all).toBe(false)
  })
})
