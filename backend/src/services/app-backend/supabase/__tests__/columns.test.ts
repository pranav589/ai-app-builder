import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { connectedHooks } from "../../../app-project/data-layer"
import { supabaseClient } from "../client"
import { columnProblems } from "../client/columns"

const model = normalizeDataModel(
  {
    collections: [
      { name: "books", label: "Books", fields: [{ name: "title", type: "string" }, { name: "ownerName", type: "string" }], seed: [], derived: {} },
      { name: "requests", label: "Requests", fields: [{ name: "book", type: "relation", to: "books" }], seed: [] },
    ],
    settings: {},
    user: { name: "A", email: "a@b.c" },
  },
  "h"
)

describe("columnProblems", () => {
  it("passes what the generated hooks name, embedded parents included", () => {
    const hook = `const TABLE = "requests"
const SELECT = "id,createdAt:created_at,ownerId:owner_id,book,book_:books!book(id,title,ownerName)"
const COLUMNS: Record<string, string> = {"book":"book"}`
    expect(columnProblems(hook, model, "")).toEqual([])
  })

  it("catches a camelCase field written in snake_case, in a hook's SELECT and COLUMNS and in a direct query", () => {
    const hook = `const TABLE = "books"
const SELECT = "id,ownerName:owner_name,title"
const COLUMNS: Record<string, string> = {"ownerName":"owner_name","title":"title"}`
    expect(columnProblems(hook, model, "")).toEqual([expect.stringContaining(`"books" has no column "owner_name"`)])
    expect(columnProblems(`supabase.from("books").select("id,writer")`, model, "")).toHaveLength(1)
  })

  it("passes every hook the client generates, likes and counts included", () => {
    const social = normalizeDataModel(
      {
        collections: [
          { name: "posts", label: "Posts", fields: [{ name: "text", type: "text" }, { name: "is-pinned", type: "boolean" }], seed: [], access: "shared", derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } } },
          { name: "likes", label: "Likes", fields: [{ name: "post", type: "relation", to: "posts" }], seed: [], access: "shared", unique: [["post", "ownerId"]] },
        ],
        settings: {},
        user: { name: "A", email: "a@b.c" },
      },
      "h"
    )
    const hooks = connectedHooks(social, ["posts", "likes"], supabaseClient("app_x_"))
    expect(Object.keys(hooks).length).toBeGreaterThan(0)
    for (const code of Object.values(hooks)) expect(columnProblems(code, social, "app_x_")).toEqual([])
  })

  it("leaves tables it doesn't know alone", () => {
    expect(columnProblems(`supabase.from("profiles").select("whatever")`, model, "")).toEqual([])
  })
})
