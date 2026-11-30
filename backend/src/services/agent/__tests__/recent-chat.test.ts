import { describe, expect, it } from "vitest"
import { formatRecentChat, type ChatRow } from "../recent-chat"
import { routerPrompt } from "@/lib/verify/router"
import { verifiedEditPrompt } from "@/lib/verify/prompts"
import { emptyDataModel } from "@app/shared/app-runtime/data-model"
import type { AppManifest } from "@app/shared/manifest/schema"

const manifest: AppManifest = { schemaVersion: 1, app: { name: "A", slug: "a" }, screens: {}, navigation: { tabs: [], initial: "home" }, collections: {}, allowedPackages: [] }

// Newest first, as the query returns them; the first row is the message being handled.
const rows: ChatRow[] = [
  { sender: "user", type: "standard", text: "More down", pipelineData: null },
  { sender: "assistant", type: "standard", text: "Updated Home, Library, Profile.", pipelineData: { version: 4 } },
  {
    sender: "assistant",
    type: "standard",
    text: "Moving the mini player lower.",
    pipelineData: { edit: { targets: ["home", "components/home/MiniPlayer.tsx"], instruction: "Move the mini player just above the tab bar" } },
  },
  { sender: "user", type: "standard", text: "The mini player should sit just above the tabs", pipelineData: { screenId: "home" } },
  { sender: "assistant", type: "build", text: "Building 7 screens", pipelineData: {} },
]

describe("formatRecentChat", () => {
  it("lists earlier turns oldest first, leaves out the current message, and keeps the resolved edit and its files", () => {
    const { block, lastEditTargets } = formatRecentChat(rows)
    expect(block).not.toContain("More down")
    expect(block.indexOf("built the screens")).toBeLessThan(block.indexOf("just above the tabs"))
    expect(block).toContain('(about the "home" screen)')
    expect(block).toContain("Move the mini player just above the tab bar")
    expect(lastEditTargets).toEqual(["home", "components/home/MiniPlayer.tsx"])
  })

  it("is empty for the first message of a project", () => {
    expect(formatRecentChat([rows[0]])).toEqual({ block: "", lastEditTargets: [] })
  })

  it("keeps only the last few turns", () => {
    const many: ChatRow[] = Array.from({ length: 30 }, (_, i) => ({ sender: "user", type: "standard", text: `m${i}`, pipelineData: null }))
    const { block } = formatRecentChat(many)
    expect(block.match(/Person/g)).toHaveLength(8)
  })
})

describe("the conversation reaches the router and the coder", () => {
  const { block } = formatRecentChat(rows)

  it("is in the router prompt before the latest message", () => {
    const p = routerPrompt(manifest, "More down", null, "local", block)
    expect(p.indexOf("MiniPlayer.tsx")).toBeLessThan(p.indexOf("User's latest message"))
    expect(routerPrompt(manifest, "More down")).not.toContain("Conversation so far")
  })

  it("is in the coder's edit prompt, and absent when there is none", () => {
    const p = verifiedEditPrompt("More down", [], { manifest, components: "", data: emptyDataModel(), history: block })
    expect(p).toContain("Conversation so far")
    expect(p).toContain("resolve it from there")
    expect(verifiedEditPrompt("x", [], { manifest, components: "", data: emptyDataModel() })).not.toContain("Conversation so far")
  })
})
