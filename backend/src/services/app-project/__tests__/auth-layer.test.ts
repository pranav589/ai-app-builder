import ts from "typescript"
import { describe, expect, it } from "vitest"
import { LOCAL_OWNER, localAuthHook } from "../auth-layer"

type Auth = {
  signIn: (email: string, password: string) => Promise<{ id: string }>
  signUp: (values: { name?: string; email: string; password: string }) => Promise<{ id: string; name: string }>
}

/** The local hook, run in Node with a plain object standing in for the persisted store. */
function localAuth(): Auth {
  const js = ts.transpileModule(localAuthHook(), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const state = { user: null as unknown, setUser: (u: unknown) => (state.user = u) }
  const require = (spec: string) => {
    expect(spec).toBe("@/stores/useAuthStore")
    return { useAuthStore: (pick: (s: typeof state) => unknown) => pick(state) }
  }
  const exports: { useAuth?: () => Auth } = {}
  new Function("exports", "require", js)(exports, require)
  return exports.useAuth!()
}

describe("local auth hook", () => {
  it("refuses what the connected backend refuses, so a sign-in screen without a password fails in the preview", async () => {
    const auth = localAuth()
    await expect(auth.signIn("priya@example.com", "")).rejects.toThrow("Enter your password.")
    await expect(auth.signUp({ name: "Priya", email: "priya@example.com", password: "" })).rejects.toThrow("Enter your password.")
    await expect(auth.signUp({ name: "Priya", email: "priya@example.com", password: "short" })).rejects.toThrow("at least 8 characters")
  })

  it("signs in and up as the one local user once a password is given", async () => {
    const auth = localAuth()
    await expect(auth.signUp({ name: "Priya", email: "priya@example.com", password: "long-enough" })).resolves.toMatchObject({ id: LOCAL_OWNER, name: "Priya" })
    await expect(auth.signIn("priya@example.com", "any")).resolves.toMatchObject({ id: LOCAL_OWNER })
  })
})
