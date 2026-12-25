"use client"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useNativeReleases } from "@/hooks/use-native-releases"

const STATUS_VARIANT = { pending: "default", approved: "secondary", building: "secondary", released: "outline", rejected: "destructive" } as const

/** Approve the native packages the gate held back, and start the Tendril app build for the approved ones. */
export function NativePackages() {
  const { requests, loading, forbidden, decide, dispatch } = useNativeReleases()

  if (forbidden) return <p className="text-sm text-muted-foreground">This page is for Tendril admins.</p>
  if (loading) return <p className="text-sm text-muted-foreground">Loading...</p>

  const approved = requests.filter((r) => r.status === "approved").length
  const error = decide.error ?? dispatch.error

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          Native packages people asked for that no Tendril app has. Approved ones are built into the next app, at most once a day.
        </p>
        <Button disabled={!approved || dispatch.isPending} onClick={() => dispatch.mutate()}>
          {dispatch.isPending ? "Starting..." : `Build now (${approved})`}
        </Button>
      </div>
      {dispatch.data === false && <p className="text-sm text-muted-foreground">Nothing started: no approved package, or a build is already running.</p>}
      {error && <p className="text-sm text-destructive">That didn&apos;t work: {error instanceof Error ? error.message : "try again."}</p>}
      {requests.length === 0 ? (
        <p className="text-sm text-muted-foreground">No native package has been asked for yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {requests.map((r) => {
            const open = r.status === "pending" || r.status === "approved" || r.status === "rejected"
            return (
              <li key={r.name} className="flex items-start justify-between gap-4 p-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-medium">{r.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">{r.version}</span>
                    <Badge variant={STATUS_VARIANT[r.status]}>{r.status}</Badge>
                    {r.since && <span className="text-xs text-muted-foreground">Tendril app {r.since}</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Asked for {r.requestCount} {r.requestCount === 1 ? "time" : "times"}
                    {r.reasons.length > 0 && ` · needs a person because ${r.reasons.join(", ")}`}
                  </p>
                </div>
                {open && (
                  <div className="flex shrink-0 gap-2">
                    {r.status !== "approved" && (
                      <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ name: r.name, decision: "approved" })}>
                        Approve
                      </Button>
                    )}
                    {r.status !== "rejected" && (
                      <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ name: r.name, decision: "rejected" })}>
                        Reject
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
