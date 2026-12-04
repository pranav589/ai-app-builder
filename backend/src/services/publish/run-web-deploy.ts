import { and, eq } from "drizzle-orm"
import { db, projectGithubLinks } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { buildExportFileMap } from "@/lib/app-project/zip-export"
import { workspaceFromDoc } from "@/lib/verify/workspace"
import { ensureAppIdentity } from "./app-identity"
import { dispatchProjectWorkflow } from "./dispatch"
import { buildEasJson } from "./eas-config"
import {
  buildWebDeployReportScript,
  buildWebDeployWorkflowYaml,
  patchAppJsonForWebDeploy,
} from "./eas-web-config"
import { markWebDispatched, markWebFailed } from "./web-deploy"
import { publishWebhookUrl } from "./publish-context"

export type RunWebDeployOptions = {
  projectId: string
  runId: string
  userId: string
  projectName: string
  previewScreens: unknown
  expoToken: string
  githubToken: string
  repoOwner: string
  repoName: string
}

export async function runWebDeploy(opts: RunWebDeployOptions): Promise<void> {
  const {
    projectId,
    runId,
    userId,
    projectName,
    previewScreens,
    expoToken,
    githubToken,
    repoOwner,
    repoName,
  } = opts

  try {
    const doc = readAppDoc(previewScreens)
    const { files } = workspaceFromDoc(doc)
    const appJsonText = files["app.json"] || ""

    const identity = await ensureAppIdentity(projectId, userId, appJsonText)

    const { files: exportFiles, binaries: exportBinaries } = await buildExportFileMap(projectId, projectName, files)
    exportFiles["app.json"] = patchAppJsonForWebDeploy(
      exportFiles["app.json"] || appJsonText,
      identity
    )
    exportFiles["eas.json"] = buildEasJson()
    exportFiles[".github/workflows/eas-web-deploy.yml"] = buildWebDeployWorkflowYaml()

    const webhookUrl = publishWebhookUrl("web-webhook", process.env.PUBLISH_WEB_WEBHOOK_URL)
    exportFiles[".github/scripts/report-web-deploy.js"] = buildWebDeployReportScript({ webhookUrl })

    const [linked] = await db
      .select()
      .from(projectGithubLinks)
      .where(and(eq(projectGithubLinks.projectId, projectId), eq(projectGithubLinks.userId, userId)))
      .limit(1)

    const commitMsg = "Publish Web App (EAS Hosting)"

    await dispatchProjectWorkflow({
      projectId,
      githubToken,
      expoToken,
      repoOwner,
      repoName,
      linked,
      exportFiles,
      exportBinaries,
      commitMessage: commitMsg,
      workflowFileName: "eas-web-deploy.yml",
      workflowInputs: {
        project_id: projectId,
        run_id: runId,
      },
      onDispatched: (info) => markWebDispatched(projectId, runId, info),
      onFailed: (error) => markWebFailed(projectId, runId, error),
    })
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    await markWebFailed(projectId, runId, error)
    throw err
  }
}
