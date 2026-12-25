import { describe, expect, it } from "vitest"
import type { PlanScreen } from "@app/shared/agent/types"
import { screenRecord } from "@app/shared/manifest/screen-record"

const collections = [
  { name: "posts", label: "Posts", fields: [{ name: "caption", type: "text" }] },
  { name: "comments", label: "Comments", fields: [{ name: "post", type: "relation", to: "posts" }, { name: "text", type: "text" }] },
]
const screen = (id: string, name: string, more: Partial<PlanScreen> = {}) => ({ id, name, purpose: "", presentation: "stack" as const, ...more })

describe("screenRecord", () => {
  it("opens a list of one record's children with the parent's id", () => {
    expect(screenRecord(screen("comments", "Comments"), collections)).toEqual({ collection: "posts", lists: { collection: "comments", field: "post" } })
    expect(screenRecord(screen("post-comments", "Post comments"), collections)).toEqual({ collection: "posts", lists: { collection: "comments", field: "post" } })
  })

  it("opens a detail screen, and a modal that edits, with their own record's id", () => {
    expect(screenRecord(screen("comment-detail", "Comment"), collections)).toEqual({ collection: "comments" })
    expect(screenRecord(screen("post-detail", "Post"), collections)).toEqual({ collection: "posts" })
    expect(screenRecord(screen("comments", "Comments", { presentation: "modal" }), collections)).toEqual({ collection: "comments" })
  })

  it("matches by purpose when the name says nothing, and finds nothing for an unrelated screen", () => {
    expect(screenRecord(screen("reader", "Reader", { purpose: "Shows one post full screen" }), collections)).toEqual({ collection: "posts" })
    expect(screenRecord(screen("settings", "Settings"), collections)).toBeUndefined()
  })
})
