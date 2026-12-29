import { describe, expect, it } from "vitest"
import type { PlanScreen } from "@app/shared/agent/types"
import { screenRecord, screenApiItem } from "@app/shared/manifest/screen-record"
import { serverSchema } from "@app/shared/manifest/server"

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

  it("matches a detail screen to its collection whatever the plural looks like", () => {
    const named = (...names: string[]) => names.map((name) => ({ name, fields: [{ name: "title", type: "string" }] }))
    expect(screenRecord(screen("expense-detail", "Expense detail"), named("expenses"))).toEqual({ collection: "expenses" })
    expect(screenRecord(screen("movie-detail", "Movie"), named("movies"))).toEqual({ collection: "movies" })
    expect(screenRecord(screen("person", "Person"), named("people"))).toEqual({ collection: "people" })
  })

  it("matches by purpose when the name says nothing, and finds nothing for an unrelated screen", () => {
    expect(screenRecord(screen("reader", "Reader", { purpose: "Shows one post full screen" }), collections)).toEqual({ collection: "posts" })
    expect(screenRecord(screen("settings", "Settings"), collections)).toBeUndefined()
  })
})

describe("screenApiItem", () => {
  const server = serverSchema.parse({
    secrets: { TMDB_KEY: { label: "TMDB key" } },
    apis: { movieDb: { label: "TMDB", baseUrl: "https://api.themoviedb.org/3", key: "TMDB_KEY", auth: { in: "query", name: "api_key" }, endpoints: { search: { path: "/search/movie", sample: {} }, movie: { path: "/movie/{movie_id}", sample: {} } } } },
  })

  it("matches a detail screen to the endpoint that loads one item, with that endpoint's path param", () => {
    expect(screenApiItem({ id: "movie-detail", name: "Movie detail" }, server)).toEqual({ api: "movieDb", endpoint: "movie", param: "movie_id" })
  })

  it("leaves other screens alone, and apps without APIs", () => {
    expect(screenApiItem({ id: "search", name: "Search" }, server)).toBeUndefined()
    expect(screenApiItem({ id: "settings", name: "Settings" }, server)).toBeUndefined()
    expect(screenApiItem({ id: "movie-detail", name: "Movie detail" }, undefined)).toBeUndefined()
  })
})
