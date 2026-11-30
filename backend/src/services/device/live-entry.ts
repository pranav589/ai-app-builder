// The one piece of code a device build adds to a generated app: an entry file that
// listens for the backend's "a newer bundle is ready" signal and tells the person so.
// It waits for that signal on a socket instead of asking: a phone with nothing changing
// costs the server nothing.
//
// It can't apply the update itself. Nothing a running Expo Go app can call makes it fetch a new
// manifest, and it can't run a downloaded bundle either (all tried on a real phone):
// DevSettings.reload() is empty in a production bundle, ExpoUpdates.reload() restarts from the
// cached copy, fetchUpdateAsync() is refused in Expo Go, opening the project's own link only
// brings the app forward, and eval() of a downloaded bundle runs nothing. Reopening the project
// from Expo Go does fetch the new one, so the notice asks for that.
//
// Device exports only (export.ts swaps package.json's `main` to it); the web
// preview and the files the AI sees never contain it.

export const DEVICE_ENTRY = "device-entry.js"

// `extra.deviceLive` ({url, hash}) comes from the manifest (manifest.ts). Without it (a Metro lane,
// or a manifest from before this existed) the entry is just the app's normal entry.
export const liveEntrySource = `import Constants from "expo-constants"
import { Alert } from "react-native"
import "expo-router/entry"

const live = Constants.expoConfig?.extra?.deviceLive
const told = new Set()

function connect(attempt) {
  // The running bundle's hash lets the server answer "you're already current" by saying nothing.
  const ws = new WebSocket(live.url + "?hash=" + encodeURIComponent(live.hash))
  let opened = false
  ws.onopen = () => {
    opened = true
  }
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data)
      if (msg.type !== "update" || msg.hash === live.hash || told.has(msg.hash)) return
      told.add(msg.hash)
      Alert.alert("Update ready", "Your latest changes are ready. Close this app and open it again from Expo Go to see them.")
    } catch {}
  }
  // Backgrounding the app or a Wi-Fi blip drops the socket; reconnecting also re-checks for a missed update.
  ws.onclose = () => setTimeout(() => connect(opened ? 0 : Math.min(attempt + 1, 6)), 400 * 2 ** attempt)
}

if (live) connect(0)
`
