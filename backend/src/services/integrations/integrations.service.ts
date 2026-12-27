import { and, count, desc, eq, max, sql } from "drizzle-orm"

import type { IntegrationProject, IntegrationsView, IntegrationStatus } from "@app/shared/api-types"
import { isBackendProviderId, providerInfo, type BackendProviderId } from "@app/shared/app-backend/providers"
import { appBackends, builds, db, projectGithubLinks, projects, projectStoreSettings } from "@/db"
import { getProvider, listProviders } from "../app-backend/registry"
import { isConnectConfigured } from "../github/config"
import { forgetConnection as forgetGithub, getConnection as getGithub } from "../github/connect"
import { forgetExpoUserConnection, getExpoUserStatus } from "../publish/publish.service"

// The account's connections in one place (the Integrations page). Each project still links its own repository,
// backend and builds from the workspace; here they're only listed, so the page can say where each one is used.

async function githubProjects(userId: string): Promise<IntegrationProject[]> {
  const rows = await db
    .select({ id: projects.id, name: projects.name, owner: projectGithubLinks.repoOwner, repo: projectGithubLinks.repoName })
    .from(projectGithubLinks)
    .innerJoin(projects, eq(projects.id, projectGithubLinks.projectId))
    .where(eq(projectGithubLinks.userId, userId))
    .orderBy(desc(projectGithubLinks.updatedAt))
  return rows.map((r) => ({ id: r.id, name: r.name, detail: `${r.owner}/${r.repo}` }))
}

async function backendProjects(userId: string, provider: BackendProviderId): Promise<IntegrationProject[]> {
  const rows = await db
    .select({ id: projects.id, name: projects.name, external: appBackends.externalProjectName, status: appBackends.status })
    .from(appBackends)
    .innerJoin(projects, eq(projects.id, appBackends.projectId))
    .where(and(eq(projects.userId, userId), eq(appBackends.provider, provider)))
    .orderBy(desc(appBackends.updatedAt))
  return rows.map((r) => ({ id: r.id, name: r.name, detail: r.status === "ready" ? (r.external ?? `${providerInfo(provider).label} project`) : r.status === "error" ? "Setup failed" : "Setting up" }))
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

// Read in the database so the whole app document never leaves it; the same rule as `pushRules` in store-settings.service.
const SENDS_PUSH = sql`jsonb_path_exists(${projects.previewScreens}, '$.data.collections[*] ? (exists(@.notify[*]) || exists(@.schedule[*].notify))')`

async function pushApps(userId: string): Promise<IntegrationsView["pushApps"]> {
  const rows = await db
    .select({ id: projects.id, name: projects.name, firebase: sql<boolean>`${projectStoreSettings.googleServices} is not null` })
    .from(projects)
    .leftJoin(projectStoreSettings, eq(projectStoreSettings.projectId, projects.id))
    .where(and(eq(projects.userId, userId), SENDS_PUSH))
    .orderBy(desc(projects.updatedAt))
  return rows.map((r) => ({ id: r.id, name: r.name, ready: Boolean(r.firebase), detail: r.firebase ? "Firebase set up" : "Needs Firebase for Android" }))
}

/** Every backend provider's account link, and the apps with a backend on it. */
async function backendAccounts(userId: string): Promise<Record<BackendProviderId, IntegrationStatus>> {
  const entries = await Promise.all(
    listProviders().map(async (p) => {
      const [connected, used] = await Promise.all([p.connect.hasConnection(userId), backendProjects(userId, p.id)])
      return [p.id, { configured: p.connect.isConfigured(), connected, account: null, projects: used }] as const
    })
  )
  return Object.fromEntries(entries) as Record<BackendProviderId, IntegrationStatus>
}

export async function getIntegrations(userId: string): Promise<IntegrationsView> {
  const [github, githubUse, expo, expoUse, backends, push] = await Promise.all([
    getGithub(userId),
    githubProjects(userId),
    getExpoUserStatus(userId),
    expoProjects(userId),
    backendAccounts(userId),
    pushApps(userId),
  ])
  return {
    accounts: {
      github: { configured: isConnectConfigured(), connected: Boolean(github), account: github?.login ?? null, projects: githubUse },
      // An Expo token is pasted in, so there is nothing for the server to be configured with.
      expo: { configured: true, connected: expo.connected, account: expo.username ?? null, projects: expoUse },
      ...backends,
    },
    pushApps: push,
  }
}

/**
 * Forgets the account link. Projects keep what they made with it (a repository, a backend project and its keys,
 * builds); pushing, schema changes and new builds ask to connect again.
 */
export async function disconnectIntegration(userId: string, id: string) {
  if (id === "github") await forgetGithub(userId)
  else if (id === "expo") await forgetExpoUserConnection(userId)
  else if (isBackendProviderId(id)) await getProvider(id).connect.forget(userId)
  else throw Object.assign(new Error("Unknown integration."), { status: 404 })
}
