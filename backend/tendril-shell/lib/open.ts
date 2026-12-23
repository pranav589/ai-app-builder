import { Alert } from "react-native"

import { host } from "./host"
import { canSelfUpdate, installedBuild } from "./update"

/** The Tendril app version a project needs (the manifest's extra.tendrilApp); 0 when it runs in any, or when the manifest can't be read: then it is simply opened. */
async function neededBuild(url: string): Promise<number> {
  try {
    const response = await fetch(url, { headers: { Accept: "application/expo+json", "Expo-Platform": "android" } })
    const manifest = (await response.json()) as { extra?: { expoClient?: { extra?: { tendrilApp?: number } } } }
    return manifest.extra?.expoClient?.extra?.tendrilApp ?? 0
  } catch {
    return 0
  }
}

/**
 * Opens a project, unless it needs a newer Tendril app than this one: it would open with stand-ins for the packages the
 * newer app has, so the person is told to update first. Resolves true when the project was opened.
 */
export async function openProject(url: string, goToSettings: () => void): Promise<boolean> {
  if ((await neededBuild(url)) > installedBuild) {
    Alert.alert(
      "This project needs a newer Tendril app",
      canSelfUpdate
        ? "It uses a feature this version of Tendril doesn't have. Update Tendril, then open it again."
        : "It uses a feature this version of Tendril doesn't have. Install the latest Tendril app from the link in Tendril's Open on your phone dialog, then open it again.",
      canSelfUpdate ? [{ text: "Not now", style: "cancel" }, { text: "Update", onPress: goToSettings }] : [{ text: "OK" }]
    )
    return false
  }
  host?.open(url)
  return true
}
