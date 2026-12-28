import { describe, expect, it } from "vitest"
import type { AppPlan, PlanScreen } from "@app/shared/agent/types"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { routeContracts } from "../prompts"

const screen = (id: string, name: string, more: Partial<PlanScreen> = {}): PlanScreen => ({ id, name, purpose: "", keyElements: [], navigatesTo: [], presentation: "stack", ...more })
const plan = (screens: PlanScreen[]) => ({ appName: "Snaps", screens }) as unknown as AppPlan
const data = {
  collections: [
    { name: "posts", label: "Posts", fields: [{ name: "caption", type: "text" }], seed: [] },
    { name: "comments", label: "Comments", fields: [{ name: "post", type: "relation", to: "posts" }, { name: "text", type: "text" }], seed: [] },
  ],
  settings: {},
  user: { name: "", email: "" },
  hash: "",
} as DataModel
const line = (contracts: string, href: string) => contracts.split("\n").find((l) => l.startsWith(`- ${href}:`))

describe("routeContracts", () => {
  const feed = screen("feed", "Feed", { presentation: "tab", navigatesTo: ["post-detail", "comments", "comment-detail"] })

  it("opens a screen named after child records in the plural with the parent's id", () => {
    const contracts = routeContracts(plan([feed, screen("comments", "Comments", { purpose: "Comments on a post" })]), data)
    expect(line(contracts, "/comments")).toMatch(/the id of a record in "posts"; it shows the "comments" records whose "post" is that post/)
  })

  it("hands a later step what the steps before it chose, not a record's id", () => {
    const contracts = routeContracts(plan([feed, screen("post-detail", "Choose a post time", { carries: ["post", "startsAt"] })]), data)
    expect(line(contracts, "/post-detail")).toContain("params { post?: string; startsAt?: string }")
    expect(line(contracts, "/post-detail")).not.toContain("id?:")
  })

  it("keeps a detail screen about one record on that record's id", () => {
    const contracts = routeContracts(plan([feed, screen("post-detail", "Post"), screen("comment-detail", "Comment")]), data)
    expect(line(contracts, "/post-detail")).toMatch(/the id of a record in "posts"; it shows that record/)
    expect(line(contracts, "/comment-detail")).toMatch(/the id of a record in "comments"; it shows that record/)
  })
})
