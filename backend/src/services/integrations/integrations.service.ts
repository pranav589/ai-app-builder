import { and, count, desc, eq, max } from "drizzle-orm"

import type { IntegrationProject, IntegrationsView, LiveIntegrationId } from "@app/shared/api-types"
import { appBackends, builds, db, projectGithubLinks, projects } from "@/db"
import { getProvider } from "../app-backend/registry"
import { isConnectConfigured } from "../github/config"
import { forgetConnection as forgetGithub, getConnection as getGithub } from "../github/connect"
import { forgetExpoUserConnection, getExpoUserStatus } from "../publish/publish.service"

// The account's connections in one place (the Integrations page). Each project still links its own repository,
// backend and builds from the workspace; here they're only listed, so the page can say where each one is used.

const supabase = () => getProvider("supabase")

async function githubProjects(userId: string): Promise<IntegrationProject[]> {
  const rows = await db
    .select({ id: projects.id, name: projects.name, owner: projectGithubLinks.repoOwner, repo: projectGithubLinks.repoName })
    .from(projectGithubLinks)
    .innerJoin(projects, eq(projects.id, projectGithubLinks.projectId))
    .where(eq(projectGithubLinks.userId, userId))
    .orderBy(desc(projectGithubLinks.updatedAt))
  return rows.map((r) => ({ id: r.id, name: r.name, detail: `${r.owner}/${r.repo}` }))
}

async function supabaseProjects(userId: string): Promise<IntegrationProject[]> {
  const rows = await db
    .select({ id: projects.id, name: projects.name, external: appBackends.externalProjectName, status: appBackends.status })
    .from(appBackends)
    .innerJoin(projects, eq(projects.id, appBackends.projectId))
    .where(and(eq(projects.userId, userId), eq(appBackends.provider, "supabase")))
    .orderBy(desc(appBackends.updatedAt))
  return rows.map((r) => ({ id: r.id, name: r.name, detail: r.status === "ready" ? (r.external ?? "Supabase project") : r.status === "error" ? "Setup failed" : "Setting up" }))
}

async function expoProjects(userId: string): Promise<IntegrationProject[]> {
  const rows = await db
    .select({ id: projects.id, name: projects.name, builds: count(builds.id), last: max(builds.createdAt) })
    .from(builds)
    .innerJoin(projects, eq(projects.id, builds.projectId))
    .where(eq(builds.userId, userId))
    .groupBy(projects.id, projects.name)
    .orderBy(desc(max(builds.createdAt)))
  return rows.map((r) => ({ id: r.id, name: r.name, detail: r.builds === 1 ? "1 app build" : `${r.builds} app builds` }))
}

export async function getIntegrations(userId: string): Promise<IntegrationsView> {
  const [github, githubUse, expo, expoUse, supabaseConnected, supabaseUse] = await Promise.all([
    getGithub(userId),
    githubProjects(userId),
    getExpoUserStatus(userId),
    expoProjects(userId),
    supabase().connect.hasConnection(userId),
    supabaseProjects(userId),
  ])
  return {
    github: { configured: isConnectConfigured(), connected: Boolean(github), account: github?.login ?? null, projects: githubUse },
    // An Expo token is pasted in, so there is nothing for the server to be configured with.
    expo: { configured: true, connected: expo.connected, account: expo.username ?? null, projects: expoUse },
    supabase: { configured: supabase().connect.isConfigured(), connected: supabaseConnected, account: null, projects: supabaseUse },
  }
}

/**
 * Forgets the account link. Projects keep what they made with it (a repository, a Supabase project and its keys,
 * builds); pushing, schema changes and new builds ask to connect again.
 */
export async function disconnectIntegration(userId: string, id: string) {
  const forget: Record<LiveIntegrationId, () => Promise<unknown>> = {
    github: () => forgetGithub(userId),
    expo: () => forgetExpoUserConnection(userId),
    supabase: () => supabase().connect.forget(userId),
  }
  if (!Object.hasOwn(forget, id)) throw Object.assign(new Error("Unknown integration."), { status: 404 })
  await forget[id as LiveIntegrationId]()
}
