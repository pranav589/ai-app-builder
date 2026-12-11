import { describe, expect, it } from "vitest"

import { matchPath, restToOp } from "../rest-ops"

describe("matchPath", () => {
  it("reads :params and ignores a query string and extra slashes", () => {
    expect(matchPath("/collections/:name/:id", "/collections/tasks/t%201")).toEqual({ name: "tasks", id: "t 1" })
    expect(matchPath("/collections/:name", "collections/tasks/?x=1")).toEqual({ name: "tasks" })
  })

  it("is null for a different shape", () => {
    expect(matchPath("/collections/:name", "/collections/tasks/t1")).toBeNull()
    expect(matchPath("/settings", "/other")).toBeNull()
  })
})

describe("restToOp", () => {
  it.each([
    ["GET", "/collections/tasks", undefined, { op: "list", collection: "tasks" }],
    ["POST", "/collections/tasks", { title: "x" }, { op: "insert", collection: "tasks", values: { title: "x" } }],
    ["GET", "/collections/tasks/t1", undefined, { op: "get", collection: "tasks", id: "t1" }],
    ["PATCH", "/collections/tasks/t1", { done: true }, { op: "update", collection: "tasks", id: "t1", patch: { done: true } }],
    ["DELETE", "/collections/tasks/t1", undefined, { op: "remove", collection: "tasks", id: "t1" }],
    ["GET", "/settings", undefined, { op: "settings" }],
    ["PUT", "/settings/theme", { value: "dark" }, { op: "setSetting", key: "theme", value: "dark" }],
    ["POST", "/auth/sign-up", { email: "a@b.c" }, { op: "auth.signUp", email: "a@b.c" }],
    ["POST", "/auth/sign-in", { email: "a@b.c" }, { op: "auth.signIn", email: "a@b.c" }],
    ["POST", "/auth/sign-out", undefined, { op: "auth.signOut" }],
    ["POST", "/auth/reset-password", { email: "a@b.c" }, { op: "auth.resetPassword", email: "a@b.c" }],
    ["GET", "/auth/me", undefined, { op: "auth.current" }],
    ["DELETE", "/auth/me", undefined, { op: "auth.deleteAccount" }],
    ["POST", "/uploads", { dataUrl: "data:x" }, { op: "upload", dataUrl: "data:x" }],
  ])("%s %s", (method, url, data, op) => {
    expect(restToOp(method, url, data)).toEqual(op)
  })

  it("maps a query to the query op, and never lets the body choose the op or the collection", () => {
    expect(restToOp("post", "/collections/posts/query", { where: { a: 1 }, op: "remove", collection: "secrets" })).toEqual({ where: { a: 1 }, op: "query", collection: "posts" })
  })

  it("is null for a route that doesn't exist", () => {
    expect(restToOp("GET", "/nope")).toBeNull()
    expect(restToOp("PUT", "/collections/tasks")).toBeNull()
  })
})
