import { readFileSync } from "node:fs"
import path from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import type { PendingEdit } from "@/lib/verify/router"
import type { LiveRun } from "../registry"

// A change to access rules touches no file. It used to be taken for "nothing changed" and thrown away.

const h = vi.hoisted(() => ({
  saveMessage: vi.fn(async (_id: string, m: { text: string; meta?: unknown }) => m),
  commitSnapshot: vi.fn(async (_id: string, doc: unknown) => ({ version: 2, doc })),
  model: vi.fn(),
  loadProject: vi.fn(),
  reviewLosses: vi.fn(async (): Promise<string | null> => null),
}))
vi.mock("../history", () => ({ saveMessage: h.saveMessage, setPhase: vi.fn(), loadProject: h.loadProject, latestPlan: vi.fn(async () => null) }))
vi.mock("../recent-chat", () => ({ loadRecentChat: vi.fn(async () => ({ block: "", lastEditTargets: [] })) }))
vi.mock("../flow-check", () => ({ reportFlowRegressions: vi.fn(async () => {}) }))
vi.mock("@/lib/versions/store", () => ({ commitSnapshot: h.commitSnapshot }))
vi.mock("@/lib/verify/coder", () => ({ coderAdapter: h.model }))
vi.mock("@/lib/verify/reply-check", () => ({ groundReply: vi.fn(async (_r: string, reply: string) => reply) }))
vi.mock("@/lib/verify/gates/render", async (original) => ({ ...(await original<object>()), describeScreenLayout: vi.fn(async () => '"Requests" left 16 (app/x.tsx:1)\n"The God of Small Things" left 16 (app/x.tsx:2)') }))

vi.mock("@/lib/verify/loss-review", async (original) => ({ ...(await original<object>()), reviewLosses: h.reviewLosses }))

import { runVerifiedEdit } from "../verified-edit"
import { describeScreenLayout } from "@/lib/verify/gates/render"

const fixture = JSON.parse(readFileSync(path.join(process.cwd(), "eval/fixtures/bugs/books.json"), "utf8")) as { doc: { manifest: { collections: Record<string, { access: unknown }> }; data: { collections: { name: string; access: unknown }[] } } }
const SENDER_ONLY = { read: { party: "book" }, create: "signedIn", update: "owner", delete: "owner" }
fixture.doc.manifest.collections.requests.access = SENDER_ONLY
fixture.doc.data.collections.find((c) => c.name === "requests")!.access = SENDER_ONLY

const run = { runId: "r", emit: vi.fn() } as unknown as LiveRun
const edit = { targets: ["app/(tabs)/(my-shelf)/(top)/requests.tsx"], instruction: "accept does nothing" }
const patches = (update: unknown) =>
  h.model.mockResolvedValue({ text: "", modelMs: 1, toolCalls: [{ name: "patch_manifest", args: { ops: [{ op: "replace", path: "/collections/requests/access/update", value: update }] } }, { name: "report_change", args: { outcome: "done", summary: "Owners can now accept." } }] })
const savedRule = () => (h.commitSnapshot.mock.calls[0][1] as AppDoc).data!.collections.find((c) => c.name === "requests")!.access
const lastMessage = () => h.saveMessage.mock.lastCall![1] as { text: string; meta: { pendingEdit: PendingEdit } }

beforeEach(() => {
  vi.clearAllMocks()
  h.loadProject.mockResolvedValue({ userId: null, designDoc: null, previewScreens: fixture.doc })
})

describe("an edit that only changes access rules", () => {
  it("asks before letting more people in, and a yes saves that same change without asking the model again", async () => {
    patches({ party: "book" })
    await runVerifiedEdit(run, "p", edit)
    expect(h.commitSnapshot).not.toHaveBeenCalled()
    expect(h.model).toHaveBeenCalledTimes(1)
    expect(lastMessage().text).toContain("After this, the person who added them, and the owner of the book.")

    const { approve } = lastMessage().meta.pendingEdit
    await runVerifiedEdit(run, "p", edit, { approved: approve })
    expect(h.model).toHaveBeenCalledTimes(1)
    expect(savedRule()).toEqual({ ...SENDER_ONLY, update: { party: "book" } })
    expect(lastMessage().text).toBe("Owners can now accept.")
  }, 60_000)

  it("saves what was agreed and never runs the model again after the yes, even when the screen looks the same", async () => {
    patches({ party: "book" })
    const looks = { ...edit, instruction: "the accept button does nothing" }
    await runVerifiedEdit(run, "p", looks)
    const { approve } = lastMessage().meta.pendingEdit

    // On a request that names a button, a file change that leaves the screen the same would normally get another try.
    patches("public")
    const files = [{ path: "components/Note.tsx", op: "write" as const, content: "export const NOTE = 1\n" }]
    await runVerifiedEdit(run, "p", looks, { approved: { ...approve!, files } })
    expect(h.model).toHaveBeenCalledTimes(1)
    expect(savedRule()).toEqual({ ...SENDER_ONLY, update: { party: "book" } })
    expect(lastMessage().text).not.toContain("can't see any difference")
  }, 60_000)

  it("saves a tighter rule at once, instead of calling it no change", async () => {
    patches("none")
    await runVerifiedEdit(run, "p", edit)
    expect(savedRule()).toEqual({ ...SENDER_ONLY, update: "none" })
  }, 60_000)

  it("drops a repair nobody asked for that would let more people in", async () => {
    patches("public")
    await runVerifiedEdit(run, "p", edit, { unattended: true })
    expect(h.commitSnapshot).not.toHaveBeenCalled()
    expect(h.saveMessage).not.toHaveBeenCalled()
  }, 60_000)

  it("doesn't ask in an app that isn't connected, where the rules do nothing yet", async () => {
    h.loadProject.mockResolvedValue({ userId: null, designDoc: null, previewScreens: { ...readAppDoc(fixture.doc), backend: { provider: "local" } } })
    patches({ party: "book" })
    await runVerifiedEdit(run, "p", edit)
    expect(h.commitSnapshot).toHaveBeenCalledTimes(1)
  }, 60_000)
})

describe("a request about looks that leaves the first screen as it was", () => {
  const FIRST = edit.targets[0]
  const doc = readAppDoc(fixture.doc)
  const OTHER = doc.screens.find((s) => s.path && s.path !== FIRST && s.code)!.path!
  const looks = { targets: [FIRST, OTHER], instruction: "make the title bigger" }
  const comment = (path: string) => ({ name: "edit_file", args: { path, hunks: [{ search: "export default function", replace: "// touched\nexport default function" }] } })
  // Shows one of the app's records: an outline without any is not judged at all.
  const LAYOUT = '"Requests" left 16 (app/x.tsx:1)\n"Would love to borrow this this weekend." left 16 (app/x.tsx:2)'

  beforeEach(() => {
    h.model.mockResolvedValue({ text: "", modelMs: 1, toolCalls: [comment(FIRST), comment(OTHER), { name: "report_change", args: { outcome: "done", summary: "The titles are bigger." } }] })
  })

  it("is not called unseen, or tried again, when another screen it changed does look different", async () => {
    let shots = 0
    vi.mocked(describeScreenLayout).mockImplementation(async (_ws, path) => (path === FIRST ? LAYOUT : `"Title" size ${20 + shots++} (app/y.tsx:1)`))
    await runVerifiedEdit(run, "p", looks)
    expect(h.model).toHaveBeenCalledTimes(1)
    expect(lastMessage().text).toBe("The titles are bigger.")
  }, 60_000)

  it("is still tried again and said when no screen looks different", async () => {
    vi.mocked(describeScreenLayout).mockResolvedValue(LAYOUT)
    await runVerifiedEdit(run, "p", looks)
    expect(h.model).toHaveBeenCalledTimes(2)
    expect(lastMessage().text).toContain("can't see any difference")
  }, 60_000)
})

describe("an edit that takes away something nobody asked to lose", () => {
  const SCREEN = edit.targets[0]
  const SENT = " || r.ownerId === user?.id"
  const reply = (search: string, replace: string) => ({ text: "", modelMs: 1, toolCalls: [{ name: "edit_file", args: { path: SCREEN, hunks: [{ search, replace }] } }, { name: "report_change", args: { outcome: "done", summary: "Accept works now." } }] })
  const LINE = "const items = all.filter((r) => r.book_?.ownerId === user?.id"
  const savedScreen = () => (h.commitSnapshot.mock.calls[0][1] as AppDoc).screens.find((s) => s.path === SCREEN)!.code!

  it("puts it back before saving, and says nothing of it", async () => {
    h.model.mockResolvedValueOnce(reply(`${LINE}${SENT});`, `${LINE});\n  const mine = items.length;`)).mockResolvedValueOnce(reply(`${LINE});`, `${LINE}${SENT});`))
    h.reviewLosses.mockResolvedValueOnce("Requests you sent are gone from the list.")
    await runVerifiedEdit(run, "p", edit)
    expect(savedScreen()).toContain(LINE + SENT)
    expect(savedScreen()).toContain("const mine")
    expect(lastMessage().text).toBe("Accept works now.")
  }, 60_000)

  it("keeps the change when putting it back would undo all of it", async () => {
    h.model.mockResolvedValueOnce(reply(`${LINE}${SENT});`, `${LINE});`)).mockResolvedValueOnce(reply(`${LINE});`, `${LINE}${SENT});`))
    h.reviewLosses.mockResolvedValueOnce("Requests you sent are gone from the list.")
    await runVerifiedEdit(run, "p", edit)
    expect(savedScreen()).not.toContain(SENT)
    expect(lastMessage().text).toContain("This change also took something away")
  }, 60_000)

  it("says so when it is still missing", async () => {
    h.model.mockResolvedValueOnce(reply(`${LINE}${SENT});`, `${LINE});`)).mockResolvedValue({ text: "", modelMs: 1, toolCalls: [{ name: "report_change", args: { outcome: "cannot", summary: "I can't." } }] })
    h.reviewLosses.mockResolvedValue("Requests you sent are gone from the list.")
    await runVerifiedEdit(run, "p", edit)
    expect(lastMessage().text).toContain("Accept works now.")
    expect(lastMessage().text).toContain("This change also took something away: Requests you sent are gone from the list.")
    h.reviewLosses.mockResolvedValue(null)
  }, 60_000)
})
