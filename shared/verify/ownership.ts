// File ownership (Section 3 of docs/verified-code-plan.md): who may write each
// path. Enforced by the gateway (workspace.ts applyChangeSet) and the policy
// gate from this phase on; extended with kit/** in Phase 7 and motion/**
// (the animation kit) after it.

import { BACKEND_CALLS_PATH, PROVIDER_CLIENT_PATHS } from "@app/shared/app-backend/providers"

const PLATFORM_PATHS = new Set(["theme/index.tsx", "theme/themes.json", "lib/backend/index.ts", ...PROVIDER_CLIENT_PATHS, BACKEND_CALLS_PATH, "data/seed.json", "data/schema.json", "package.json", "app.json", "tsconfig.json"])

/** Written by the manifest compiler, never by the AI: the root layout, every route group's layout (manifest/routes.ts nests them up to three deep), the entry redirect, the launch-link redirect, typed navigation, the own tab bar's types, the data types, the server API client, the AI client, the live updates, the rooms and the roles. */
const COMPILER_PATH = /^app\/(\([^/)]+\)\/){0,3}_layout\.tsx$|^app\/index\.tsx$|^app\/\+native-intent\.tsx$|^lib\/nav\.ts$|^lib\/server\.ts$|^lib\/ai\.ts$|^lib\/live\.ts$|^lib\/rooms\.ts$|^lib\/roles\.ts$|^lib\/payments\.ts$|^lib\/tab-bar\.ts$|^data\/types\.ts$/

/**
 * The one slice of the platform's kit a project owns: its look. The kit itself stays locked so a fix to it reaches
 * every app; this is the per-project way to restyle it, and a change to it can change every screen (changesEveryScreen).
 */
const PROJECT_KIT_PATH = "kit/style.ts"

/** Whether editing the file can change how any screen looks: the screens that use the kit all have to be checked again. */
export const changesEveryScreen = (path: string) => path === PROJECT_KIT_PATH

export function isPlatformOwned(path: string): boolean {
  if (path === PROJECT_KIT_PATH) return false
  return PLATFORM_PATHS.has(path) || path.startsWith("kit/") || path.startsWith("motion/") || path.startsWith("animation/") || path.startsWith("fonts/") || path.startsWith("toast/") || path.startsWith("format/") || path.startsWith("notifications/") || path.startsWith("live-feed/") || path.startsWith("map/")
}

export function isCompilerOwned(path: string): boolean {
  return COMPILER_PATH.test(path)
}

/** Screen files under app/ (other than compiler-owned layouts), components/**, lib/**, stores/** except platform/compiler paths. */
export function isAppOwned(path: string): boolean {
  if (isPlatformOwned(path) || isCompilerOwned(path)) return false
  return path === PROJECT_KIT_PATH || path.startsWith("app/") || path.startsWith("components/") || path.startsWith("hooks/") || path.startsWith("lib/") || path.startsWith("stores/")
}
