// Builds the Expo Updates manifest (docs.expo.dev/technical-specs/expo-updates-1) Expo Go
// expects from the public GET /api/device/[projectId]/manifest route: a development one for the
// live preview (Metro behind this server, hot.ts), or a production one from a ready build's S3
// output (build.ts) when the live preview can't start. Modeled on Expo's own reference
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
import { getObjectJson, getObjectText, signedDownloadUrl } from "@/lib/storage"
import { DEVICE_ENTRY } from "./live-entry"
import { TENDRIL_APP } from "./tendril-app"

export type DeviceManifestPlatform = "ios" | "android"

type ExportMetadata = {
  fileMetadata: Partial<Record<DeviceManifestPlatform, { bundle: string; assets: { path: string; ext: string }[] }>>
}

type ExpoClient = Record<string, unknown> & { slug?: string; extra?: object; experiments?: { reactCompiler?: boolean } }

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

/** A stored build's id, from where its files are (build.ts). */
export const buildIdOf = (s3Prefix: string) => path.posix.basename(s3Prefix)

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
 * The fields both manifests share. Expo Go hands expoClient to the running app as
 * Constants.expoConfig, so `deviceLive` tells the device entry (live-entry.ts) where to listen and which build it is, and `deviceErrors`
 * where to report uncaught errors. `deviceProject` marks the project's notifications, so a tap opens it; `tendrilApp` is the
 * oldest Tendril app that can run it, for an app Expo Go can't.
 * The scope key is stable across rebuilds, so Expo Go's "recently opened" list treats repeat
 * builds as the same app rather than creating a new entry each time.
 */
function manifestBase(expoClient: ExpoClient, opts: { projectId: string; projectName: string; liveUrl: string; errorsUrl: string; needsTendrilApp: boolean }, build?: string) {
  return {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    runtimeVersion: SDK_RUNTIME_VERSION,
    metadata: {},
    expoClient: {
      ...expoClient,
      extra: {
        ...expoClient.extra,
        deviceLive: { url: opts.liveUrl, build },
        deviceErrors: { url: opts.errorsUrl },
        deviceProject: opts.projectId,
        // Push tokens made in the Tendril app belong to its Expo project, not the creator's.
        ...(opts.needsTendrilApp && { tendrilApp: TENDRIL_APP.version, eas: { projectId: TENDRIL_APP.expoProjectId } }),
      },
    },
    scopeKey: `@anonymous/${expoClient.slug ?? slugify(opts.projectName)}-${opts.projectId}`,
  }
}

/** null when this build's export didn't include `platform`. */
export async function buildDeviceManifest(opts: {
  s3Prefix: string
  platform: DeviceManifestPlatform
  projectId: string
  projectName: string
  /** Where the phone's live-update client (live-entry.ts) connects. */
  liveUrl: string
  /** Where the phone reports uncaught errors (POST /api/device/:projectId/errors). */
  errorsUrl: string
  needsTendrilApp: boolean
}): Promise<object | null> {
  const { s3Prefix, platform } = opts

  const [metadataText, appJsonText, hashesText, locations] = await Promise.all([
    getObjectText(`${s3Prefix}metadata.json`),
    getObjectText(`${s3Prefix}app.json`),
    getObjectText(`${s3Prefix}hashes.json`),
    // Unchanged files stay where an earlier build uploaded them; builds made before this map existed have none.
    getObjectJson<Record<string, string>>(`${s3Prefix}locations.json`),
  ])
  const at = (relKey: string) => locations?.[relKey] ?? s3Prefix + relKey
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

  const { expoClient, scopeKey, ...base } = manifestBase(expoClientOf(appJsonText), opts, buildIdOf(s3Prefix))
  return {
    ...base,
    // Not Metro's fixed "bundle": Expo Go caches downloaded assets by key and skips the download
    // when it already has that key, so a fixed key made it run whichever bundle it fetched first
    // (another project's, or a stale build). expo export's filename embeds a content hash.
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

/** Whether the export's app.json turns the React Compiler on, which is one of the bundle's options. */
export const usesReactCompiler = (projectDir: string) =>
  Boolean(expoClientOf(fs.readFileSync(path.join(projectDir, "app.json"), "utf8")).experiments?.reactCompiler)

/** The live preview's development bundle as Metro serves it, behind this server's proxy at `metroBase`. */
export function devBundleUrl(metroBase: string, platform: DeviceManifestPlatform, reactCompiler: boolean): string {
  // The options `expo start` puts in its own manifest, except lazy: a lazily bundled import() is
  // fetched from the origin root, where this server can't tell which project it belongs to.
  const query = new URLSearchParams({
    platform,
    dev: "true",
    hot: "false",
    lazy: "false",
    "transform.engine": "hermes",
    "transform.bytecode": "1",
    "transform.routerRoot": "app",
    ...(reactCompiler ? { "transform.reactCompiler": "true" } : {}),
    unstable_transformProfile: "hermes-stable",
  })
  return `${metroBase}/${path.posix.basename(DEVICE_ENTRY, ".js")}.bundle?${query}`
}

/**
 * A development manifest (what `expo start` serves) for the live preview: Expo Go loads the bundle
 * from `metroBase` with Fast Refresh on, and fetches assets from Metro as the app asks for them, so
 * there's nothing to list or sign.
 */
export function buildDevDeviceManifest(opts: {
  projectDir: string
  platform: DeviceManifestPlatform
  projectId: string
  projectName: string
  /** host[:port] the phone reaches this server at. */
  host: string
  metroBase: string
  liveUrl: string
  errorsUrl: string
  needsTendrilApp: boolean
}): object {
  const { projectDir, platform, projectId, host, metroBase } = opts
  const client = expoClientOf(fs.readFileSync(path.join(projectDir, "app.json"), "utf8"))
  const { expoClient, scopeKey, ...base } = manifestBase(client, opts)
  return {
    ...base,
    launchAsset: {
      // Fresh each time, for the same reason the production manifest's key names the content.
      key: `dev-${randomUUID()}`,
      contentType: "application/javascript",
      url: devBundleUrl(metroBase, platform, Boolean(client.experiments?.reactCompiler)),
    },
    assets: [],
    extra: {
      expoClient: { ...expoClient, hostUri: host },
      // `developer` is what makes Expo Go run the app in development mode (Fast Refresh, dev menu).
      expoGo: { debuggerHost: host, developer: { tool: "expo-cli", projectRoot: projectId }, packagerOpts: { dev: true }, mainModuleName: path.posix.basename(DEVICE_ENTRY, ".js") },
      scopeKey,
    },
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
