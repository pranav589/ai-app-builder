// Builds the Expo Updates manifests (docs.expo.dev/technical-specs/expo-updates-1) Expo Go and the Tendril app open: a
// project's, which launches the shared prebuilt phone runtime (runtime/) that then loads the project's modules, and the
// Tendril app's home screen's, from its stored export (tendril-shell.ts). Modeled on Expo's own reference
// implementation (github.com/expo/custom-expo-updates-server) and @expo/cli's
// ExpoGoManifestHandlerMiddleware, with one deliberate difference found by this project's own
// real-device POC: a fresh `id` and `createdAt` on every response, always -- Expo Go stores
// manifests in SQLite with UNIQUE(scope_key, commit_time) and crashes (SQLiteConstraintException)
// on a repeat of the same pair, which a content-derived id (the reference server's approach) would
// risk on a second launch of the same build.

import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import FormData from "form-data"

import { slug as slugify } from "@app/shared/app-project/scaffold"
import { SDK_RUNTIME_VERSION, SDK_VERSION } from "@/lib/device/export"
import { getObjectText, signedDownloadUrl } from "@/lib/storage"
import { TENDRIL_APP } from "./tendril-app"

export type DeviceManifestPlatform = "ios" | "android"

type ExportMetadata = {
  fileMetadata: Partial<Record<DeviceManifestPlatform, { bundle: string; assets: { path: string; ext: string }[] }>>
}

type ExpoClient = Record<string, unknown> & { slug?: string; extra?: object }

const ASSET_CONTENT_TYPE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ttf: "font/ttf",
  otf: "font/otf",
  xml: "application/xml",
  json: "application/json",
}

const SIGNED_URL_TTL_SECONDS = 3600

function assetKey(assetPath: string): string {
  return assetPath.split(/[\\/]/).pop()!
}

/**
 * The project's app.json as the manifest's expoClient. Metro fills `sdkVersion` in via
 * @expo/config's full resolution (from the installed `expo` package version); raw app.json never
 * has it, since modern apps use `runtimeVersion` instead. Expo Go's native side still requires the
 * field to be present on this older manifest shape.
 */
function expoClientOf(appJsonText: string): ExpoClient {
  const appJson = JSON.parse(appJsonText)
  return { sdkVersion: SDK_VERSION, ...(appJson.expo ?? appJson) }
}

/**
 * The fields both manifests share. Expo Go hands expoClient to the running app as Constants.expoConfig, so `deviceLive`
 * tells the runtime (runtime/entry.ts) where its socket is, and `deviceErrors` where to report uncaught errors; the home
 * screen has neither. `deviceProject` marks the project's notifications, so a tap opens it; `tendrilApp` is the oldest
 * Tendril app that can run it (0 for Expo Go).
 * The scope key is stable across opens, so Expo Go's "recently opened" list treats them as the same app rather than
 * creating a new entry each time.
 */
function manifestBase(expoClient: ExpoClient, opts: { projectId: string; projectName: string; liveUrl?: string; errorsUrl?: string; tendrilApp: number }) {
  return {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    runtimeVersion: SDK_RUNTIME_VERSION,
    metadata: {},
    expoClient: {
      ...expoClient,
      extra: {
        ...expoClient.extra,
        ...(opts.liveUrl && { deviceLive: { url: opts.liveUrl } }),
        ...(opts.errorsUrl && { deviceErrors: { url: opts.errorsUrl } }),
        deviceProject: opts.projectId,
        // Push tokens made in the Tendril app belong to its Expo project, not the creator's.
        ...(opts.tendrilApp > 0 && { tendrilApp: opts.tendrilApp, eas: { projectId: TENDRIL_APP.expoProjectId } }),
      },
    },
    scopeKey: `@anonymous/${expoClient.slug ?? slugify(opts.projectName)}-${opts.projectId}`,
  }
}

/** The manifest of an export stored under `s3Prefix` (build.ts uploadExport); null when it didn't include `platform`. */
export async function buildDeviceManifest(opts: {
  s3Prefix: string
  platform: DeviceManifestPlatform
  projectId: string
  projectName: string
  tendrilApp: number
}): Promise<object | null> {
  const { s3Prefix, platform } = opts

  const [metadataText, appJsonText, hashesText] = await Promise.all([
    getObjectText(`${s3Prefix}metadata.json`),
    getObjectText(`${s3Prefix}app.json`),
    getObjectText(`${s3Prefix}hashes.json`),
  ])
  const at = (relKey: string) => s3Prefix + relKey
  const metadata: ExportMetadata = JSON.parse(metadataText)
  const hashes: Record<string, string> = JSON.parse(hashesText)
  const fileMeta = metadata.fileMetadata[platform]
  if (!fileMeta) return null

  const bundleRelKey = fileMeta.bundle.split("\\").join("/")
  const [launchAssetUrl, assets] = await Promise.all([
    signedDownloadUrl(at(bundleRelKey), SIGNED_URL_TTL_SECONDS),
    Promise.all(
      fileMeta.assets.map(async (a) => {
        const relKey = a.path.split("\\").join("/")
        return {
          key: assetKey(a.path),
          contentType: ASSET_CONTENT_TYPE[a.ext] ?? "application/octet-stream",
          url: await signedDownloadUrl(at(relKey), SIGNED_URL_TTL_SECONDS),
          hash: hashes[relKey],
          // Optional in the spec, but Expo's reference server always sends it: the client names
          // the downloaded file key + fileExtension, and a font saved without ".ttf" never loads
          // (icons rendered blank with no error).
          fileExtension: `.${a.ext}`,
        }
      })
    ),
  ])

  const { expoClient, scopeKey, ...base } = manifestBase(expoClientOf(appJsonText), opts)
  return {
    ...base,
    // Not Metro's fixed "bundle": Expo Go caches downloaded assets by key and skips the download
    // when it already has that key, so a fixed key made it run whichever bundle it fetched first
    // (another app's, or a stale export). expo export's filename embeds a content hash.
    launchAsset: {
      key: path.posix.basename(bundleRelKey, path.posix.extname(bundleRelKey)),
      contentType: "application/javascript",
      url: launchAssetUrl,
      hash: hashes[bundleRelKey],
    },
    assets,
    extra: { expoClient, scopeKey },
  }
}

/**
 * The phone runtime's manifest (runtime/): every project launches the same bundle, keyed by the runtime's version, so
 * Expo Go or the Tendril app (through its expo-updates) downloads it (and the assets it lists) once and then starts from
 * its own copy. The project's code is what
 * `deviceRuntime.modules` answers, and later edits come over the live socket.
 */
export function buildRuntimeDeviceManifest(opts: {
  appJson: string
  platform: DeviceManifestPlatform
  projectId: string
  projectName: string
  runtime: { version: string; dir: string }
  /** Where this server serves the runtime's files (routes: /api/device/runtime). */
  runtimeBase: string
  modulesUrl: string
  liveUrl: string
  errorsUrl: string
  /** The oldest Tendril app that can run the project, or 0 for Expo Go. */
  tendrilApp: number
}): object {
  const { platform, runtime, runtimeBase } = opts
  const metadata: ExportMetadata = JSON.parse(fs.readFileSync(path.join(runtime.dir, platform, "metadata.json"), "utf8"))
  const fileMeta = metadata.fileMetadata[platform]
  if (!fileMeta) throw new Error(`The phone runtime has no ${platform} build.`)
  const filesBase = `${runtimeBase}/${runtime.version}/${platform}`
  const posix = (p: string) => p.split("\\").join("/")
  const { expoClient, scopeKey, ...base } = manifestBase(expoClientOf(opts.appJson), opts)
  return {
    ...base,
    launchAsset: { key: `runtime-${runtime.version}-${platform}`, contentType: "application/javascript", url: `${filesBase}/${posix(fileMeta.bundle)}` },
    assets: fileMeta.assets.map((a) => ({
      key: assetKey(a.path),
      contentType: ASSET_CONTENT_TYPE[a.ext] ?? "application/octet-stream",
      url: `${filesBase}/${posix(a.path)}`,
      fileExtension: `.${a.ext}`,
    })),
    extra: { expoClient: { ...expoClient, extra: { ...expoClient.extra, deviceRuntime: { modules: opts.modulesUrl, assets: `${runtimeBase}/asset?path=` } } }, scopeKey },
  }
}

/**
 * A manifest in the form the phone asked for: Expo Go and expo-updates accept multipart, but the launcher of an Expo
 * development build reads the body as plain JSON.
 */
export function encodeManifest(manifest: object, accept: string | undefined): { contentType: string; body: Buffer } {
  if (accept?.includes("application/expo+json") && !accept.includes("multipart/mixed")) {
    return { contentType: "application/expo+json", body: Buffer.from(JSON.stringify(manifest)) }
  }
  const form = new FormData()
  form.append("manifest", JSON.stringify(manifest), { contentType: "application/json" })
  form.append("extensions", JSON.stringify({ assetRequestHeaders: {} }), { contentType: "application/json" })
  const boundary = form.getBoundary()
  return { contentType: `multipart/mixed; boundary=${boundary}`, body: form.getBuffer() }
}
