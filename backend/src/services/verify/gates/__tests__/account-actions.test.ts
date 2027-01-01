import { describe, expect, it } from "vitest"
import type { Workspace } from "@app/shared/verify/types"
import type { Gate } from "../../pipeline"
import { accountActionsGate, newSignInGate } from "../account-actions"

const HOOK = { "hooks/useAuth.ts": "export const useAuth = () => ({ signOut() {}, deleteAccount() {} })" }
const ws = (files: Record<string, string>) => ({ files }) as unknown as Workspace
const messages = async (gate: Gate, files: Record<string, string>) => (await gate(ws(files))).diagnostics.map((d) => d.message)

describe("accountActionsGate", () => {
  const gate = accountActionsGate("app/profile.tsx")

  it("names each action the account screen lacks", async () => {
    const found = await messages(gate, { ...HOOK, "app/profile.tsx": "const { signOut } = useAuth()" })
    expect(found).toHaveLength(1)
    expect(found[0]).toContain("deleteAccount()")
  })

  it("accepts them in a component the screen is built from", async () => {
    const files = { ...HOOK, "app/profile.tsx": 'import { AccountMenu } from "@/components/AccountMenu"', "components/AccountMenu.tsx": "const { signOut, deleteAccount } = useAuth()" }
    expect(await messages(gate, files)).toEqual([])
  })

  it("asks nothing of an app without accounts", async () => {
    expect(await messages(gate, { "app/profile.tsx": "" })).toEqual([])
  })
})

describe("newSignInGate", () => {
  const signIn = { "app/sign-in.tsx": "await signIn(email, password)" }

  it("holds an edit that brings sign-in to both actions, on any screen", async () => {
    const gate = newSignInGate(ws({ "app/home.tsx": "" }))
    expect(await messages(gate, { ...HOOK, ...signIn, "app/home.tsx": "" })).toHaveLength(2)
    expect(await messages(gate, { ...HOOK, ...signIn, "app/home.tsx": "signOut(); deleteAccount()" })).toEqual([])
    expect(await messages(gate, { "app/home.tsx": "changed" })).toEqual([])
  })

  it("leaves an app that already had sign-in alone", async () => {
    expect(await messages(newSignInGate(ws(signIn)), { ...signIn, "app/home.tsx": "changed" })).toEqual([])
  })
})
