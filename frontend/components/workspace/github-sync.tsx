"use client"

import { AlertTriangle, Download } from "lucide-react"

import type { GithubPullResult } from "@app/shared/api-types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useGithubPull } from "@/hooks/use-github-pull"
import { getApiErrorMessage } from "@/lib/api-client"

const MAX_FILES_SHOWN = 8

const outcome = (r: GithubPullResult) =>
  r.status === "up_to_date"
    ? "Already up to date."
    : r.status === "no_app_changes"
      ? `Nothing to pull: only files Tendril doesn't pull changed${r.skipped.length ? ` (${r.skipped.join(", ")})` : ""}.`
      : `Pulled ${r.changed.length} ${r.changed.length === 1 ? "file" : "files"} as version ${r.version}. Reloading…`

function PullButton({ projectId }: { projectId: string }) {
  const pull = useGithubPull(projectId)
  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={pull.isPending} onClick={() => pull.mutate()}>
        {pull.isPending ? <Spinner className="size-3" /> : <Download className="size-3" />}
        Pull changes
      </Button>
      {pull.isError && (
        <Alert variant="destructive" className="py-2">
          <AlertDescription className="whitespace-pre-wrap text-xs">{getApiErrorMessage(pull.error, "We couldn't pull from GitHub.")}</AlertDescription>
        </Alert>
      )}
      {pull.isSuccess && <p className="text-xs text-muted-foreground">{outcome(pull.data)}</p>}
    </div>
  )
}

/** In the push dialog of a linked project: bring edits made on GitHub back into Tendril. */
export function PullChanges({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">Edited the app's code on GitHub? Pull those changes into Tendril. They're checked like any other edit before they become a new version.</p>
      <PullButton projectId={projectId} />
    </div>
  )
}

/** Shown when a push was refused because the repo has edits Tendril doesn't have: pull them in, or overwrite them. */
export function RemoteChanges({ projectId, files, onOverwrite }: { projectId: string; files: string[]; onOverwrite: () => void }) {
  return (
    <Alert className="space-y-3 border-amber-500/30 bg-amber-500/5 py-3">
      <AlertTriangle className="size-4 text-amber-500" />
      <AlertDescription className="space-y-3 text-xs text-foreground">
        <p className="font-medium">The repository has changes that aren&apos;t in Tendril</p>
        {files.length > 0 ? (
          <ul className="space-y-0.5 font-mono text-[11px] text-muted-foreground">
            {files.slice(0, MAX_FILES_SHOWN).map((f) => (
              <li key={f}>{f}</li>
            ))}
            {files.length > MAX_FILES_SHOWN && <li>and {files.length - MAX_FILES_SHOWN} more</li>}
          </ul>
        ) : (
          <p className="text-muted-foreground">Its history changed since Tendril last pushed, so what changed can&apos;t be told.</p>
        )}
        <p className="text-muted-foreground">Pull them in to keep them, then push again. Or overwrite them with what Tendril has.</p>
        <div className="flex flex-wrap items-start gap-2">
          <PullButton projectId={projectId} />
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => {
              if (window.confirm("Overwrite these changes on GitHub with Tendril's version? They stay in the repo's history, but the files will change.")) onOverwrite()
            }}
          >
            Overwrite on GitHub
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}
