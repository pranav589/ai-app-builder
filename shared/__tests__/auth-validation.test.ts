import { describe, expect, it } from "vitest"

import { isDisposableEmail, validateCredentials } from "../auth-validation"

describe("isDisposableEmail", () => {
  it("spots a throwaway-inbox domain whatever its case", () => {
    expect(isDisposableEmail("x@mailinator.com")).toBe(true)
    expect(isDisposableEmail(" X@Yopmail.COM ")).toBe(true)
  })

  it("spots a subdomain of a throwaway provider", () => {
    expect(isDisposableEmail("a@x.mailinator.com")).toBe(true)
  })

  it("lets an ordinary address through, including one that merely ends the same way", () => {
    expect(isDisposableEmail("a@gmail.com")).toBe(false)
    expect(isDisposableEmail("a@notmailinator.com")).toBe(false)
    expect(isDisposableEmail("a@mailinator.com.example.org")).toBe(false)
  })
})

describe("validateCredentials", () => {
  const input = { name: "Ada", email: "a@mailinator.com", password: "longenough" }

  it("refuses a disposable address at sign-up", () => {
    expect(validateCredentials("sign-up", input).email).toMatch(/permanent email/)
  })

  it("still lets someone with such an address sign in", () => {
    expect(validateCredentials("sign-in", input)).toEqual({})
  })
})
