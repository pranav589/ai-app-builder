import { beforeEach, describe, expect, it, vi } from "vitest"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppPlan } from "@app/shared/agent/types"
import type { FlowResult } from "@/lib/verify/flows"

const plan = {
  appName: "Habits",
  screens: [],
  flows: [
    { name: "Add a habit", steps: [{ open: "today" }, { press: "add-habit", on: "today" }, { expect: "saved" }] },
    { name: "Delete a habit", steps: [{ open: "today" }, { press: "delete-habit", on: "today" }, { expect: "saved" }] },
  ],
} as unknown as AppPlan

const runFlows = vi.hoisted(() => vi.fn<() => Promise<FlowResult[] | null>>())
const playableFlows = vi.hoisted(() => vi.fn((flows: unknown[]) => flows))
const runVerifiedEdit = vi.hoisted(() => vi.fn(async () => ({ needsPlan: false })))
const loadProject = vi.hoisted(() => vi.fn(async (): Promise<{ previewScreens: unknown }> => ({ previewScreens: null })))
const saveMessage = vi.hoisted(() => vi.fn(async (_id: string, m: { text: string }) => m))

vi.mock("../history", () => ({ latestPlan: async () => plan, loadProject, saveMessage }))
vi.mock("../verified-edit", () => ({ runVerifiedEdit }))
vi.mock("../verify-glue", () => ({ withCurrentPlatform: (ws: unknown) => ws }))
vi.mock("@app/shared/manifest/migrate", () => ({ ensureManifest: () => ({}) }))
vi.mock("@/lib/verify/workspace", () => ({ workspaceFromDoc: () => ({ files: {} }) }))
vi.mock("@/lib/verify/flows", () => ({ runFlows, playableFlows, routesOf: () => ({}) }))
vi.mock("../../timing", () => ({ logTiming: () => {} }))

const { playFlows, repairFlows, reportFlowRegressions } = await import("../flow-check")

const run = { projectId: "p1", emit: vi.fn() }
const fail = (flow: string, screens = ["today", "habit-editor"]): FlowResult => ({ flow, ok: false, problem: `Step 2 broke in ${flow}`, screen: '"Add habit"', screens })
const lastMessage = () => (saveMessage.mock.calls.at(-1)?.[1] as { text: string }).text

describe("playFlows", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("plays an app that keeps its data on the phone", async () => {
    runFlows.mockResolvedValueOnce([{ flow: "Add a habit", ok: true }])
    expect(await playFlows("p1")).toHaveLength(1)
  })

  it("never calls a flow broken in an app that talks to its own backend, which can't be reached from here", async () => {
    const doc = readAppDoc(null)
    loadProject.mockResolvedValueOnce({ previewScreens: { ...doc, backend: { ...doc.backend, provider: "supabase", direct: true } } })
    expect(await playFlows("p1")).toBeNull()
    expect(runFlows).not.toHaveBeenCalled()
  })
})

describe("repairFlows", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("edits the screens the failed flow went through, then says it works", async () => {
    runFlows.mockResolvedValueOnce([{ flow: "Delete a habit", ok: true }])
    await repairFlows(run, "p1", [fail("Delete a habit")])
    expect(runVerifiedEdit).toHaveBeenCalledTimes(1)
    const [, , edit] = runVerifiedEdit.mock.calls[0] as unknown as [unknown, string, { targets: string[]; instruction: string }]
    expect(edit.targets).toEqual(["today", "habit-editor"])
    expect(edit.instruction).toContain('Delete a habit: open the "today" screen, then press "delete-habit" on "today"')
    expect(edit.instruction).toContain("Step 2 broke in Delete a habit")
    expect(lastMessage()).toContain('"Delete a habit" work now')
  })

  it("says nothing about a flow left out of the replay because a public API didn't answer", async () => {
    runFlows.mockResolvedValueOnce([])
    await repairFlows(run, "p1", [fail("Delete a habit")])
    expect(saveMessage).not.toHaveBeenCalled()
  })

  it("stops after two rounds and says plainly what still fails", async () => {
    runFlows.mockResolvedValueOnce([{ ...fail("Delete a habit"), problem: "Step 3 broke instead" }]).mockResolvedValue([fail("Delete a habit")])
    await repairFlows(run, "p1", [fail("Delete a habit")])
    expect(runVerifiedEdit).toHaveBeenCalledTimes(2)
    expect(lastMessage()).toContain("still doesn't")
    expect(lastMessage()).toContain("**Delete a habit**: Step 2 broke in Delete a habit")
  })

  it("doesn't pay for a second round when the first left the flow failing exactly as before", async () => {
    runFlows.mockResolvedValue([fail("Delete a habit")])
    await repairFlows(run, "p1", [fail("Delete a habit")])
    expect(runVerifiedEdit).toHaveBeenCalledTimes(1)
    expect(lastMessage()).toContain("still doesn't")
  })

  it("replays only the flows that failed and targets the opened screen when none was recorded", async () => {
    runFlows.mockResolvedValueOnce([{ flow: "Add a habit", ok: true }])
    await repairFlows(run, "p1", [fail("Add a habit", [])])
    const [, flows] = runFlows.mock.calls[0] as unknown as [unknown, { name: string }[]]
    expect(flows.map((f) => f.name)).toEqual(["Add a habit"])
    const [, , edit] = runVerifiedEdit.mock.calls[0] as unknown as [unknown, string, { targets: string[] }]
    expect(edit.targets).toEqual(["today"])
  })

  it("plays nothing when the code no longer has the flows' controls", async () => {
    playableFlows.mockReturnValueOnce([])
    await repairFlows(run, "p1", [fail("Add a habit")])
    expect(runFlows).not.toHaveBeenCalled()
  })

  it("says nothing when the replay can't run", async () => {
    runFlows.mockResolvedValueOnce(null)
    await repairFlows(run, "p1", [fail("Add a habit")])
    expect(saveMessage).not.toHaveBeenCalled()
  })
})

describe("reportFlowRegressions", () => {
  const before = { ws: { files: { before: "1" } }, routes: {} } as never
  const after = { ws: { files: { after: "1" } }, routes: {} } as never

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("says which flow the edit broke", async () => {
    runFlows.mockResolvedValueOnce([{ flow: "Add a habit", ok: true }, fail("Delete a habit")]).mockResolvedValueOnce([{ flow: "Delete a habit", ok: true }])
    await reportFlowRegressions(run, "p1", plan.flows, before, after)
    const [, replayed] = runFlows.mock.calls[1] as unknown as [unknown, { name: string }[]]
    expect(replayed.map((f) => f.name)).toEqual(["Delete a habit"])
    expect(lastMessage()).toContain("**Delete a habit**: Step 2 broke in Delete a habit")
  })

  it("stays quiet about a flow that was already failing, and when nothing fails", async () => {
    runFlows.mockResolvedValueOnce([fail("Delete a habit")]).mockResolvedValueOnce([fail("Delete a habit")])
    await reportFlowRegressions(run, "p1", plan.flows, before, after)
    runFlows.mockResolvedValueOnce([{ flow: "Add a habit", ok: true }])
    await reportFlowRegressions(run, "p1", plan.flows, before, after)
    expect(runFlows).toHaveBeenCalledTimes(3)
    expect(saveMessage).not.toHaveBeenCalled()
  })
})
