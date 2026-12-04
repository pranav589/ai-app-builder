import { and, eq } from "drizzle-orm"
import { db, projectGithubLinks, projects } from "@/db"
import { GithubApiError } from "../github/api"
import { RemoteDivergedError } from "../github/push"
import { getAccess as getGithubAccess, markRevoked as markGithubRevoked } from "../github/connect"
import { getAccess as getExpoAccess } from "./expo-connect"
import { assertProjectBuilt } from "../app-project/zip-export"

// What every publish (native build, web deploy, over-the-air update) needs before it dispatches a workflow in the
// creator's repo, and how its GitHub failures are reported.

/** The connected GitHub token needs 'workflow' scope to dispatch an Actions build/deploy. */
export function requireWorkflowScope(scope: string) {
  const scopes = scope.split(/[\s,]+/)
  if (!scopes.includes("workflow")) {
    throw Object.assign(
      new Error(
        "GitHub Actions workflow permission ('workflow' scope) is required to publish builds. Please reconnect your GitHub account in the Push dialog to grant workflow permissions."
      ),
      { status: 409, code: "github_workflow_scope_missing" }
    )
  }
}

/**
 * Awaits the actual publish/web-deploy dispatch (it was fire-and-forget here before, which
 * silently dropped this exact error mapping and the revoked-token bookkeeping -- the old
 * Next.js route awaited it too, for the same reason: the caller needs to know right away
 * whether the dispatch itself failed, not just that a build/run row was queued).
 */
export async function runPublishAndMapErrors(userId: string, run: () => Promise<unknown>) {
  try {
    await run()
  } catch (err) {
    // The repo has edits a publish would overwrite: the creator decides in the GitHub dialog, so say so.
    if (err instanceof RemoteDivergedError) {
      throw Object.assign(new Error(`${err.message} Open Push to GitHub to pull them in or overwrite them, then publish again.`), { status: 409, code: err.code })
    }
    if (err instanceof GithubApiError) {
      if (err.status === 401 || err.code === "auth_expired") {
        await markGithubRevoked(userId)
        throw Object.assign(new Error("GitHub authorization has expired. Please reconnect GitHub."), {
          status: 401,
          code: "github_auth_expired",
        })
      }
      if (err.status === 404) {
        throw Object.assign(
          new Error("GitHub returned 404 Not Found. This usually occurs when GitHub token lacks the 'workflow' scope. Please reconnect GitHub in the Push dialog."),
          { status: 502, code: "github_not_found" }
        )
      }
      throw Object.assign(new Error(err.message), { status: 502, code: err.code || "github_error" })
    }
    throw Object.assign(new Error(err instanceof Error ? err.message : "Failed to publish build"), {
      status: 500,
      code: "publish_failed",
    })
  }
}

/** A built project the user owns, linked to GitHub, with a workflow-scoped GitHub token and an Expo token. */
export async function requirePublishContext(userId: string, projectId: string) {
  const [project] = await db
    .select({ name: projects.name, previewScreens: projects.previewScreens })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)

  if (!project) throw Object.assign(new Error("Project not found."), { status: 404 })
  assertProjectBuilt(project.previewScreens)

  const [linked] = await db
    .select()
    .from(projectGithubLinks)
    .where(and(eq(projectGithubLinks.projectId, projectId), eq(projectGithubLinks.userId, userId)))
    .limit(1)

  if (!linked) {
    throw Object.assign(new Error("Project is not linked to GitHub. Please push to GitHub first before publishing."), { status: 409, code: "not_linked" })
  }

  const githubAccess = await getGithubAccess(userId)
  if (!githubAccess) {
    throw Object.assign(new Error("GitHub account not connected or authorization expired."), { status: 409, code: "github_not_connected" })
  }
  requireWorkflowScope(githubAccess.scope)

  const expoAccess = await getExpoAccess(userId)
  if (!expoAccess) {
    throw Object.assign(new Error("Expo account not connected."), { status: 409, code: "expo_not_connected" })
  }

  return { project, linked, githubAccess, expoAccess }
}

/**
 * Where a workflow reports to for a route other than the native build's: a dedicated override env var, else the
 * native build's PUBLISH_WEBHOOK_URL with its path swapped (so one tunnel in local dev serves every report), else the
 * public app URL.
 */
export function publishWebhookUrl(route: "web-webhook" | "update-webhook" | "submit-webhook", override: string | undefined): string {
  if (override) return override
  if (process.env.PUBLISH_WEBHOOK_URL) return process.env.PUBLISH_WEBHOOK_URL.replace(/\/api\/publish\/webhook\/?$/, `/api/publish/${route}`)
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "")
  return `${appUrl}/api/publish/${route}`
}
