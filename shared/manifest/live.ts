import { BACKEND_CALLS_MODULE, type BackendFeatures } from "@app/shared/app-backend/providers"
import { dependents } from "@app/shared/app-runtime/data-model"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import type { FileMap } from "@app/shared/verify/types"

// The app's side of "live" collections (lib/live.ts, compiler-owned): while the app is open it listens for changes other
// people make and reads the lists that show them again. A change is only a signal, never data: what a person sees still
// comes from the hooks' own queries, with counts, parents and access rules applied. So the hooks don't know about it,
// and ones the AI edited are live too.

export const LIVE_PATH = "lib/live.ts"

type LiveOptions = { queryClientModule?: string; features?: BackendFeatures; files: FileMap }

/** Collection -> the query keys that show it. */
function liveKeys(data: DataModel): Record<string, string[]> {
  return Object.fromEntries(data.collections.filter((c) => c.live).map((c) => [c.name, [c.name, ...dependents(c, data).map((d) => d.name)]]))
}

const source = (keys: Record<string, string[]>, queryClientModule: string) => `import { useEffect } from "react"
import { AppState } from "react-native"
import { watchCollections } from "${BACKEND_CALLS_MODULE}"
import { queryClient } from "${queryClientModule}"

/** Each live collection and the queries that show its records. */
const SHOWN_BY: Record<string, string[]> = ${JSON.stringify(keys)}
const LIVE = Object.keys(SHOWN_BY)
/** Changes that come together are read once. */
const TOGETHER_MS = 250

/** who: the signed-in person's id, null for nobody, undefined while that isn't known yet. */
export function useLiveData(who: string | null | undefined): void {
  useEffect(() => {
    if (who === undefined) return
    const stale = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop: (() => void) | undefined

    const read = () => {
      timer = undefined
      // A list read in the middle of a save would briefly undo what the person just did.
      if (queryClient.isMutating()) {
        timer = setTimeout(read, TOGETHER_MS)
        return
      }
      for (const key of stale) void queryClient.invalidateQueries({ queryKey: [key] })
      stale.clear()
    }
    const changed = (names: string[]) => {
      for (const name of names) for (const key of SHOWN_BY[name] ?? []) stale.add(key)
      timer ??= setTimeout(read, TOGETHER_MS)
    }
    // Once listening (again), everything is read: whatever changed before that was missed.
    const listen = () => {
      stop ??= watchCollections(LIVE, (name) => changed([name]), () => changed(LIVE))
    }
    const pause = () => {
      stop?.()
      stop = undefined
    }

    if (AppState.currentState !== "background") listen()
    const states = AppState.addEventListener("change", (state) => {
      if (state === "active") listen()
      else if (state === "background") pause()
    })
    return () => {
      states.remove()
      pause()
      clearTimeout(timer)
    }
  }, [who])
}
`

/** lib/live.ts and the root layout's part that runs it. Undefined for an app with nothing live, or without a backend that tells it about changes. */
export function liveSource(data: DataModel, { queryClientModule, features, files }: LiveOptions): { file: string; part: { imports: string; components: string; elements: string } } | undefined {
  const keys = liveKeys(data)
  if (!Object.keys(keys).length || !features?.live || !queryClientModule) return undefined
  const accounts = files["hooks/useAuth.ts"] !== undefined
  return {
    file: source(keys, queryClientModule),
    part: {
      imports: `${accounts ? `import { useAuth } from "@/hooks/useAuth"\n` : ""}import { useLiveData } from "@/lib/live"\n`,
      components: `// Shows other people's changes to the manifest's "live" collections as they happen.
function LiveData() {
${accounts ? `  const { user, isLoading } = useAuth()\n  useLiveData(isLoading ? undefined : (user?.id ?? null))` : "  useLiveData(null)"}
  return null
}
`,
      elements: `\n        <LiveData />`,
    },
  }
}
