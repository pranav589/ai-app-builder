import { eq } from "drizzle-orm"
import { db, projects, projectStoreSettings, type ProjectStoreSettingsRow } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { backendFeatures } from "@app/shared/app-backend/providers"
import { describeNotifyRule } from "@app/shared/app-runtime/notify-rule"
import { describeScheduleRule } from "@app/shared/app-runtime/schedule-rule"
import type { StoreSettingsUpdate, StoreSettingsView } from "@app/shared/api-types"
import {
  appJsonPlugins,
  checkStoreReadiness,
  ICON_SIZE,
  PERMISSION_TEXT_MAX,
  permissionsNeeded,
  readPngInfo,
  STORE_ICON_PATH,
  STORE_PERMISSIONS,
  STORE_SPLASH_PATH,
} from "@app/shared/app-project/store-readiness"
import { workspaceFromDoc } from "@/lib/verify/workspace"
import { ensureAppIdentity, isIdentityLocked, setBundleId } from "../publish/app-identity"
import { getObjectBuffer, putObject, signedDownloadUrl } from "../storage"
import type { BinaryMap } from "../app-project/zip-export"
import { applyStoreSettings } from "./apply"
import { checkGoogleServices, GOOGLE_SERVICES_PATH } from "./firebase"

export class StoreSettingsError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export type StoreImageKind = "icon" | "splash"

// App Store app names allow 30 characters; the home screen shows fewer.
const DISPLAY_NAME_MAX = 30
const URL_MAX = 500
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

const imageKey = (projectId: string, kind: StoreImageKind) => `store/${projectId}/${kind}.png`

async function getRow(projectId: string): Promise<ProjectStoreSettingsRow | null> {
  const [row] = await db.select().from(projectStoreSettings).where(eq(projectStoreSettings.projectId, projectId)).limit(1)
  return row ?? null
}

async function upsert(projectId: string, patch: Partial<Omit<ProjectStoreSettingsRow, "projectId" | "updatedAt">>) {
  const values = { ...patch, updatedAt: new Date() }
  await db.insert(projectStoreSettings).values({ projectId, ...values }).onConflictDoUpdate({ target: projectStoreSettings.projectId, set: values })
}

async function projectSource(projectId: string) {
  const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) throw new StoreSettingsError("Project not found.", 404)
  const doc = readAppDoc(project.previewScreens)
  const collections = doc.data?.collections ?? []
  const pushRules = collections.flatMap((c) => [
    ...(c.notify ?? []).map((rule) => describeNotifyRule(rule, c.name)),
    ...(c.schedule ?? []).flatMap((rule) => (rule.notify ? [describeScheduleRule(rule, c.name)] : [])),
  ])
  return { files: workspaceFromDoc(doc).files, collections, pushRules, pushSent: backendFeatures(doc.backend).push }
}

const projectAppJson = async (projectId: string) => (await projectSource(projectId)).files["app.json"] ?? ""

const appNameOf = (appJson: string) => {
  try {
    return String((JSON.parse(appJson) as { expo?: { name?: string } }).expo?.name ?? "")
  } catch {
    return ""
  }
}

export async function getStoreSettings(projectId: string, userId: string): Promise<StoreSettingsView> {
  const { files, collections, pushRules, pushSent } = await projectSource(projectId)
  const appJson = files["app.json"] ?? ""
  const [row, identity, locked] = await Promise.all([getRow(projectId), ensureAppIdentity(projectId, userId, appJson), isIdentityLocked(projectId)])
  const plugins = appJsonPlugins(appJson)
  const permissionText = row?.permissionText ?? {}
  const firebase = row?.googleServices ? checkGoogleServices(row.googleServices, identity.androidPackage) : null
  const push = pushRules.length
    ? { rules: pushRules, packageName: identity.androidPackage, firebaseProject: firebase?.projectId ?? null, firebaseProblem: firebase?.problem ?? null }
    : null
  return {
    displayName: row?.displayName ?? null,
    appName: appNameOf(appJson),
    privacyUrl: row?.privacyUrl ?? null,
    supportUrl: row?.supportUrl ?? null,
    ascAppId: row?.ascAppId ?? null,
    splashBackground: row?.splashBackground ?? null,
    permissionText,
    iconUrl: row?.iconKey ? await signedDownloadUrl(row.iconKey, 600) : null,
    splashUrl: row?.splashKey ? await signedDownloadUrl(row.splashKey, 600) : null,
    bundleId: identity.iosBundleId,
    bundleIdLocked: locked,
    permissions: permissionsNeeded(plugins).map(({ id, label, hint }) => ({ id, label, hint })),
    push,
    readiness: checkStoreReadiness({
      hasIcon: Boolean(row?.iconKey),
      privacyUrl: row?.privacyUrl ?? null,
      bundleId: identity.iosBundleId,
      plugins,
      permissionText,
      files,
      collections,
      push: push ? { firebase: Boolean(firebase && !firebase.problem), sent: pushSent } : undefined,
    }),
  }
}

/** "" clears; anything else must be an https URL. */
function cleanUrl(value: string | undefined, label: string): string | null | undefined {
  if (value === undefined) return undefined
  const v = value.trim()
  if (!v) return null
  let url: URL
  try {
    url = new URL(v)
  } catch {
    throw new StoreSettingsError(`${label} must be a full web address, like https://example.com/privacy.`)
  }
  if (url.protocol !== "https:" || v.length > URL_MAX) throw new StoreSettingsError(`${label} must be an https:// address.`)
  return v
}

function cleanPermissionText(input: Record<string, string> | undefined): Record<string, string> | undefined {
  if (input === undefined) return undefined
  const known = new Set<string>(STORE_PERMISSIONS.map((p) => p.id))
  const out: Record<string, string> = {}
  for (const [id, text] of Object.entries(input)) {
    if (!known.has(id) || typeof text !== "string") throw new StoreSettingsError("Unknown permission.")
    const t = text.trim()
    if (t.length > PERMISSION_TEXT_MAX) throw new StoreSettingsError(`Keep each permission text under ${PERMISSION_TEXT_MAX} characters.`)
    if (t) out[id] = t
  }
  return out
}

/** "" clears; a file for another package or no Firebase project at all is refused with what to do instead. */
async function cleanGoogleServices(projectId: string, userId: string, text: string): Promise<string | null> {
  if (!text.trim()) return null
  const identity = await ensureAppIdentity(projectId, userId, await projectAppJson(projectId))
  const { problem } = checkGoogleServices(text, identity.androidPackage)
  if (problem) throw new StoreSettingsError(problem)
  return text
}

export async function updateStoreSettings(projectId: string, userId: string, input: StoreSettingsUpdate): Promise<StoreSettingsView> {
  const displayName = input.displayName === undefined ? undefined : input.displayName.trim() || null
  if (displayName && displayName.length > DISPLAY_NAME_MAX) throw new StoreSettingsError(`Keep the app name to ${DISPLAY_NAME_MAX} characters.`)
  const splashBackground = input.splashBackground === undefined ? undefined : input.splashBackground.trim() || null
  if (splashBackground && !HEX_COLOR.test(splashBackground)) throw new StoreSettingsError("The splash background must be a colour like #1A1A2E.")
  const patch = {
    displayName,
    splashBackground,
    privacyUrl: cleanUrl(input.privacyUrl, "The privacy policy URL"),
    supportUrl: cleanUrl(input.supportUrl, "The support URL"),
    permissionText: cleanPermissionText(input.permissionText),
  }
  // The bundle ID first: it is the change most likely to be refused, and nothing is saved when it is.
  if (input.bundleId !== undefined) await setBundleId(projectId, userId, input.bundleId.trim(), await projectAppJson(projectId))
  // After the bundle ID: the file must name the package the app has once this save is done.
  const googleServices = input.googleServices === undefined ? undefined : await cleanGoogleServices(projectId, userId, input.googleServices)
  const defined = Object.fromEntries(Object.entries({ ...patch, googleServices }).filter(([, v]) => v !== undefined))
  if (Object.keys(defined).length) await upsert(projectId, defined)
  return getStoreSettings(projectId, userId)
}

/** Remembers the App Store Connect app ID a submission used, so the next one doesn't ask again. */
export async function saveAscAppId(projectId: string, ascAppId: string): Promise<void> {
  await upsert(projectId, { ascAppId })
}

/** Stores an uploaded icon or splash. Returns a warning worth showing, if any. */
export async function saveStoreImage(projectId: string, kind: StoreImageKind, bytes: Buffer): Promise<{ warning: string | null }> {
  const info = readPngInfo(bytes)
  if (!info) throw new StoreSettingsError("Upload a PNG image.")
  if (kind === "icon" && (info.width !== ICON_SIZE || info.height !== ICON_SIZE)) {
    throw new StoreSettingsError(`The icon must be ${ICON_SIZE}×${ICON_SIZE} pixels; this one is ${info.width}×${info.height}.`)
  }
  const key = imageKey(projectId, kind)
  await putObject(key, bytes, "image/png")
  await upsert(projectId, kind === "icon" ? { iconKey: key } : { splashKey: key })
  // Apple's App Store icon may not be transparent; an RGBA PNG can still be fully opaque, so this only warns.
  return { warning: kind === "icon" && info.hasAlpha ? "This icon has an alpha channel. The App Store rejects icons with transparency, so make sure it is fully opaque." : null }
}

/**
 * The app.json and image files an export ships for the creator's store settings. An image that can't be read from
 * storage is left out (and app.json doesn't point at it), so a storage hiccup can't break the build.
 */
export async function storeExportFiles(projectId: string, appJsonText: string): Promise<{ appJson: string; binaries: BinaryMap }> {
  const row = await getRow(projectId)
  if (!row) return { appJson: appJsonText, binaries: {} }
  const binaries: BinaryMap = {}
  const load = async (key: string | null, path: string) => {
    if (!key) return
    try {
      binaries[path] = await getObjectBuffer(key)
    } catch (e) {
      console.error("reading a store image failed; exporting without it", key, e)
    }
  }
  await Promise.all([load(row.iconKey, STORE_ICON_PATH), load(row.splashKey, STORE_SPLASH_PATH)])
  if (row.googleServices) binaries[GOOGLE_SERVICES_PATH] = Buffer.from(row.googleServices)
  const appJson = applyStoreSettings(appJsonText, {
    displayName: row.displayName,
    hasIcon: STORE_ICON_PATH in binaries,
    hasSplash: STORE_SPLASH_PATH in binaries,
    splashBackground: row.splashBackground,
    permissionText: row.permissionText,
    hasGoogleServices: Boolean(row.googleServices),
  })
  return { appJson, binaries }
}
