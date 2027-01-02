// How an app names itself to online services ("kit/net.ts"). Android's own name for every app is "okhttp", which
// Wikipedia and OpenStreetMap's place search refuse with a 403. The preview is a browser and iOS names the
// app, so such an app worked everywhere until it was opened on an Android phone. Part of the kit because every app has
// it, and older apps get it with their next edit (platform-kits.ts).

export const NET_PATH = "kit/net.ts"

export const NET_SOURCE = `// Platform module: names the app to the online services it reads. Loaded by the kit, never rewrite.
import { Platform } from "react-native"

const NAME = "MobileApp/1.0"

type Named = typeof fetch & { named?: true }

// Loaded again on a live update, and wrapped once.
if (Platform.OS === "android" && !(globalThis.fetch as Named).named) {
  const send = globalThis.fetch
  const named: Named = (input, init) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (!headers.has("User-Agent")) headers.set("User-Agent", NAME)
    return send(input, { ...init, headers })
  }
  named.named = true
  globalThis.fetch = named
}

export {}
`
