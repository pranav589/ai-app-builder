// The push module ("notifications/push.ts"), used only by the compiled root layout of an app with "notify" rules on a
// backend of its own that sends pushes (shared/manifest/push.ts). It links the phone to the person signed in on it; the app's
// database does the sending (app-backend/supabase/push-sql.ts).

export const PUSH_SOURCE = `// Platform module: push notifications. The root layout uses it; screens never need to.
import AsyncStorage from "@react-native-async-storage/async-storage"
import Constants from "expo-constants"
import { useGlobalSearchParams, usePathname } from "expo-router"
import * as Notifications from "expo-notifications"
import { useEffect, useRef } from "react"
import { Platform } from "react-native"
import { useForegroundCount, useNotificationPermission } from "@/notifications"

type Options = {
  /** Calls a function of the app's database. */
  rpc: (name: string, args: Record<string, string | null>) => Promise<unknown>
  /** Tells the listener whenever the person saved something. */
  onSaved: (listener: () => void) => () => void
  /** The screens a push may open, by id. */
  open: Record<string, (id: string) => void>
  /** Those of them that show the news of a push by themselves, as it happens (a chat). Missing in a root layout from before it existed. */
  live?: string[]
}

const config = Constants.expoConfig
// Push tokens belong to an Expo project: the published app's own, or the Tendril app's in a phone preview. The browser
// preview has none, so nothing here runs there.
const expoProject: string | undefined = config?.extra?.eas?.projectId
/** Set in a phone preview: the Tendril app holds every project, so a push names the one it is for. */
const project: string | null = config?.extra?.deviceProject ?? null
const STORED = (project ?? config?.slug ?? "app") + ":push-token"
// A phone preview reloads the app when it comes back from the background, to get its live connection back, which can be
// just after a tap opened a screen. The tap is kept that long, so the reloaded app opens it again.
const KEPT_TAP = STORED + ":tap"
const KEEP_TAP_MS = 15_000

// One change at a time, or signing out and in again could undo each other.
let queue: Promise<unknown> = Promise.resolve()
const inTurn = (work: () => Promise<unknown>) => (queue = queue.then(work).catch((e) => console.warn("[push] could not update this phone's registration", e)))

/** Who this phone was registered for since the app started. */
let registeredFor: string | null = null

async function register(userId: string, rpc: Options["rpc"]) {
  if (registeredFor === userId) return
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: expoProject })
  // Kept before it is sent, so a phone is never registered without knowing it.
  await AsyncStorage.setItem(STORED, token)
  await rpc("app_push_register", { device_token: token, device_platform: Platform.OS, device_expo_project: expoProject ?? null, device_project: project })
  registeredFor = userId
}

/** Signed out: the next person on this phone must not get the last one's pushes. The token stays stored until that worked, so a sign-out without a connection is finished later. */
async function unregister(rpc: Options["rpc"]) {
  registeredFor = null
  const token = await AsyncStorage.getItem(STORED)
  if (!token) return
  await rpc("app_push_unregister", { device_token: token })
  await AsyncStorage.removeItem(STORED)
}

// Long enough for the screen to show that it saved.
const ASK_AFTER_MS = 1000
let asked = false
// Each tap is acted on once, however often the app mounts this.
const opened = new Set<string>()
/** A tap waiting for the app to leave its first route (app/index.tsx), which redirects and would replace the screen it opened. */
let waiting: { screen: string; id: string } | null = null

function keepTap(tap: string, screen: string, id: string) {
  if (!project) return
  void AsyncStorage.setItem(KEPT_TAP, JSON.stringify({ tap, screen, id, at: Date.now() }))
  setTimeout(() => void AsyncStorage.removeItem(KEPT_TAP), KEEP_TAP_MS)
}

/** The live screen in front of the person, with the record it is about: a push about just that says nothing new. */
let watching: string | null = null
const isWatched = (data: Record<string, unknown> | null | undefined) => watching !== null && (data?.project ?? null) === project && watching === data?.opens + "/" + data?.id

// Replaces the handler of "@/notifications", which shows everything.
Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const show = !isWatched(request.content.data)
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false }
  },
})

/** userId: who is signed in; null for nobody, undefined while that isn't known yet. */
export function usePush(userId: string | null | undefined, options: Options): void {
  const { status, request } = useNotificationPermission()
  const foreground = useForegroundCount()
  const latest = useRef(options)
  const path = usePathname()
  const { id } = useGlobalSearchParams()
  const started = path !== "/"
  const startedRef = useRef(started)

  useEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    const screen = path.slice(1)
    watching = userId && typeof id === "string" && latest.current.live?.includes(screen) ? screen + "/" + id : null
  }, [userId, path, id])

  // Also on coming back to the app, for what failed without a connection.
  useEffect(() => {
    if (!expoProject || userId === undefined) return
    const { rpc } = latest.current
    if (userId === null) void inTurn(() => unregister(rpc))
    else if (status === "granted") void inTurn(() => register(userId, rpc))
  }, [userId, status, foreground])

  // Asked once the person has done something others may answer to, never when the app opens.
  useEffect(() => {
    if (!expoProject || !userId || status !== "undetermined") return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = latest.current.onSaved(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (asked) return
        asked = true
        void request()
      }, ASK_AFTER_MS)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [userId, status, request])

  const openWaiting = () => {
    if (!waiting || !startedRef.current) return
    const { screen, id } = waiting
    waiting = null
    latest.current.open[screen](id)
  }

  useEffect(() => {
    startedRef.current = started
    openWaiting()
  }, [started])

  useEffect(() => {
    if (!userId) return
    const open = (response: Notifications.NotificationResponse | null) => {
      const request = response?.notification.request
      const data = request?.content.data
      if (!response || !request || typeof data?.opens !== "string" || (data.project ?? null) !== project) return
      const tap = request.identifier + "@" + response.notification.date
      const screens = latest.current.open
      if (opened.has(tap) || !Object.keys(screens).includes(data.opens)) return
      opened.add(tap)
      waiting = { screen: data.opens, id: String(data.id) }
      keepTap(tap, data.opens, waiting.id)
      openWaiting()
    }
    if (project) {
      AsyncStorage.getItem(KEPT_TAP).then((kept) => {
        const { tap, screen, id, at } = JSON.parse(kept ?? "{}")
        if (typeof tap !== "string" || !(Date.now() - at < KEEP_TAP_MS) || opened.has(tap) || !Object.keys(latest.current.open).includes(screen)) return
        opened.add(tap)
        waiting = { screen, id: String(id) }
        openWaiting()
      }, () => {})
    }
    // The tap that started the app happened before anything was listening.
    Notifications.getLastNotificationResponseAsync().then(open, () => {})
    const sub = Notifications.addNotificationResponseReceivedListener(open)
    return () => sub.remove()
  }, [userId])
}
`
