// The code a device export adds to a generated app (export.ts writes these files; the web
// preview and the files the AI sees never contain them).
//
// Live preview (hot.ts) runs the development bundle, so code edits reach the phone by Fast
// Refresh over Metro's own /hot socket, keeping the app's state. The entry's socket only covers
// what Fast Refresh can't: an app config change (app.json, package.json) needs the manifest
// fetched again, which a development app can do itself with DevSettings.reload().
//
// A production bundle (served only when the live preview couldn't start) can't reload itself:
// DevSettings.reload() is empty there, ExpoUpdates.reload() restarts from the cached copy,
// fetchUpdateAsync() is refused in Expo Go (all tried on a real phone). So once a newer build lands
// it can only ask the person to reopen the project.

export const DEVICE_ENTRY = "device-entry.js"
export const DEVICE_ASSET_PLUGIN = "device-assets.js"

// `extra.deviceLive` ({url}) comes from the manifest (manifest.ts). Without it (a Metro lane,
// or a manifest from before this existed) the entry is just the app's normal entry.
export const liveEntrySource = `import Constants from "expo-constants"
import { Alert, DevSettings } from "react-native"
import "expo-router/entry"

const live = Constants.expoConfig?.extra?.deviceLive
let told = false

function connect(attempt) {
  const ws = new WebSocket(live.url)
  let opened = false
  ws.onopen = () => {
    opened = true
  }
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data)
      if (__DEV__ && msg.type === "reload") DevSettings.reload()
      if (!__DEV__ && msg.type === "build" && !told) {
        told = true
        Alert.alert("Update ready", "Your latest changes are ready. Close this app and open it again from Expo Go to see them.")
      }
    } catch {}
  }
  // Backgrounding the app or a Wi-Fi blip drops the socket.
  ws.onclose = () => setTimeout(() => connect(opened ? 0 : Math.min(attempt + 1, 6)), 400 * 2 ** attempt)
}

if (live) connect(0)
`

// A Metro asset-data plugin (metroConfigForDevice in shared/app-project/scaffold.ts loads it). In
// development the phone builds asset URLs from the bundle's origin root, which on this server
// isn't the project's Metro; an absolute location is used as-is (expo-asset's selectAssetSource).
export const assetPluginSource = `module.exports = (asset) => {
  const base = process.env.DEVICE_ASSET_BASE
  if (base && asset.httpServerLocation.startsWith("/")) asset.httpServerLocation = base + asset.httpServerLocation
  return asset
}
`
