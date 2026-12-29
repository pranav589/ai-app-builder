// Columns the app's code names that its backend's tables don't have. The connected client knows how its code names
// them (app-backend/app-client.ts columnProblems); this only asks it. Every file is checked on every change, not just
// the changed ones: a wrong column always breaks its query (the screen shows nothing), so one already there is fixed
// by the next edit rather than kept.

import type { AppManifest } from "@app/shared/manifest/schema"
import { dataFromManifest } from "@app/shared/manifest/compile"
import { isAppOwned } from "@app/shared/verify/ownership"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
import { appClientFor } from "../../app-backend/clients"

export function clientColumnDiagnostics(ws: Workspace): Diagnostic[] {
  const problems = ws.backend && appClientFor(ws.backend)?.columnProblems
  if (!problems || !ws.manifest) return []
  const model = dataFromManifest(undefined, ws.manifest as AppManifest)
  return Object.entries(ws.files).flatMap(([file, code]) =>
    isAppOwned(file) ? problems(code, model).map((message) => ({ gate: "policy" as const, code: "unknown_column", severity: "error" as const, file, message })) : []
  )
}
