import { requireOptionalNativeModule } from "expo"
import { useCallback, useEffect, useState } from "react"
import { Alert } from "react-native"

import { host } from "./host"

const application = requireOptionalNativeModule<{ nativeBuildVersion?: string }>("ExpoApplication")

/** The build number of this app, 0 where it can't be read (Expo Go). */
export const installedBuild = Number(application?.nativeBuildVersion ?? 0)

type Latest = { version: number; sha256: string; url: string }
export type UpdateStatus = "checking" | "current" | "available" | "downloading" | "confirm" | "unavailable"

/** Only apps built from version 4 on can install an update themselves; an older one is reinstalled from the link in Tendril. */
export const canSelfUpdate = typeof host?.installUpdate === "function"

/** The build the server asks projects for. It sits next to the server that made this app, which is where the home screen comes from. */
async function fetchLatest(shellUrl: string): Promise<Latest | null> {
  const response = await fetch(new URL("/api/device/tendril-app/latest", shellUrl).toString())
  return response.ok ? ((await response.json()) as Latest) : null
}

/** Whether a newer Tendril app is out, and the steps to install it: Android shows its own confirmation at the end. */
export function useAppUpdate() {
  const [latest, setLatest] = useState<Latest | null>(null)
  const [status, setStatus] = useState<UpdateStatus>("checking")
  const [error, setError] = useState<string | null>(null)

  const check = useCallback(async () => {
    const shellUrl = host?.shellUrl()
    if (!canSelfUpdate || !shellUrl) return setStatus("unavailable")
    setStatus("checking")
    try {
      const found = await fetchLatest(shellUrl)
      setLatest(found)
      setStatus(found && found.version > installedBuild ? "available" : "current")
    } catch {
      setStatus("unavailable")
    }
  }, [])

  const start = useCallback(async () => {
    if (!host || !latest) return
    if (!host.canInstallUpdates()) {
      Alert.alert(
        "Allow updates",
        "Android asks once before an app may install updates. Turn on the switch for Tendril, then come back and tap Update again.",
        [{ text: "Cancel", style: "cancel" }, { text: "Open settings", onPress: () => host?.openInstallSettings() }]
      )
      return
    }
    setError(null)
    setStatus("downloading")
    try {
      await host.installUpdate(latest.url, latest.sha256)
      setStatus("confirm")
    } catch (e) {
      setError(e instanceof Error ? e.message : "The update failed.")
      setStatus("available")
    }
  }, [latest])

  useEffect(() => {
    void check()
    // Android turned the install down, or the person did.
    const failed = host?.addListener("updateFailed", ({ message }) => {
      setError(message)
      setStatus("available")
    })
    return () => failed?.remove()
  }, [check])

  return { status, latest, error, check, start }
}
