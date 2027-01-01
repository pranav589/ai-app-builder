// An app people sign in to must let them sign out and delete their account (Apple rejects one without the second). In a
// build the plan names the screen for it (PlanScreen.account); an edit that brings sign-in may put them on any screen.

import { isAppOwned } from "@app/shared/verify/ownership"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
import type { Gate } from "../pipeline"
import { codeOf } from "./flow-controls"

const ACTIONS = [
  { call: "signOut", label: "Sign out" },
  { call: "deleteAccount", label: "Delete account" },
]

const SIGN_IN_CALL = /\bsignIn\s*\(/

const missingFrom = (code: string, file: string, where: string): Diagnostic[] =>
  ACTIONS.filter(({ call }) => !new RegExp(`\\b${call}\\b`).test(code)).map(({ call, label }) => ({
    gate: "policy",
    code: "missing_account_action",
    severity: "error",
    file,
    message: `People sign in to this app, and ${where} has no "${label}". Add one that awaits ${call}() from useAuth().`,
  }))

const asGate = (check: (ws: Workspace) => Diagnostic[]): Gate =>
  function accountActions(ws: Workspace) {
    const t0 = performance.now()
    const diagnostics = check(ws)
    return { gate: "policy", ok: !diagnostics.length, ms: performance.now() - t0, diagnostics }
  }

/** For the plan's account screen while it is written. An app without the account hook has no accounts to leave. */
export const accountActionsGate = (path: string): Gate =>
  asGate((ws) => (ws.files["hooks/useAuth.ts"] === undefined ? [] : missingFrom(codeOf(ws, path), path, "this screen, where they leave it,")))

const screensOf = (ws: Workspace) => Object.entries(ws.files).filter(([path]) => /\.tsx$/.test(path) && isAppOwned(path))

/** For an edit: only one that brings sign-in to the app is held to it, so an older app without them can still be changed. */
export const newSignInGate = (before: Workspace): Gate =>
  asGate((ws) => {
    if (screensOf(before).some(([, code]) => SIGN_IN_CALL.test(code))) return []
    const now = screensOf(ws)
    const signIn = now.find(([, code]) => SIGN_IN_CALL.test(code))
    return signIn ? missingFrom(now.map(([, code]) => code).join("\n"), signIn[0], "no screen") : []
  })
