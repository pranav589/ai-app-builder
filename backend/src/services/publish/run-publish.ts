import { and, eq } from "drizzle-orm"
import {
  db,
  projectGithubLinks,
  type BuildFormat,
  type BuildPlatform,
} from "@/db"
import { nativeExportFiles } from "./native-export"
import { markDispatched, markFailed } from "./builds"
import { dispatchProjectWorkflow } from "./dispatch"
import { buildReportScript, buildWorkflowYaml, profileName } from "./eas-config"

export type PublishBuildOptions = {
  projectId: string
  userId: string
  projectName: string
  previewScreens: unknown
  buildId: string
  platform: BuildPlatform
  format: BuildFormat
  version: string
  expoToken: string
  githubToken: string
  repoOwner: string
  repoName: string
}

export async function publishBuild(opts: PublishBuildOptions): Promise<void> {
  const {
    projectId,
    userId,
    projectName,
    previewScreens,
    buildId,
    platform,
    format,
    version,
    expoToken,
    githubToken,
    repoOwner,
    repoName,
  } = opts

  try {
    const { files: exportFiles, binaries: exportBinaries, nativeHash } = await nativeExportFiles({ projectId, userId, projectName, previewScreens, version })
    exportFiles[".github/workflows/eas-build.yml"] = buildWorkflowYaml()

    const webhookUrl =
      process.env.PUBLISH_WEBHOOK_URL ||
      (process.env.NEXT_PUBLIC_APP_URL
        ? `${process.env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/api/publish/webhook`
        : "http://localhost:3000/api/publish/webhook")
    exportFiles[".github/scripts/report-build.js"] = buildReportScript({ webhookUrl })

    const [linked] = await db
      .select()
      .from(projectGithubLinks)
      .where(and(eq(projectGithubLinks.projectId, projectId), eq(projectGithubLinks.userId, userId)))
      .limit(1)

    const profile = profileName(platform, format)
    const commitMsg = `Publish ${platform.toUpperCase()} ${format.toUpperCase()} v${version}`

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
      workflowFileName: "eas-build.yml",
      workflowInputs: {
        build_id: buildId,
        platform,
        format,
        profile,
      },
      onDispatched: (info) => markDispatched(buildId, { ...info, nativeHash }),
      onFailed: (error) => markFailed(buildId, { error }),
    })
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    await markFailed(buildId, { error })
    throw err
  }
}
