"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Github } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { useGithubRepos, useGithubStatus, useImportFromGithub } from "@/hooks/use-github"
import { getApiErrorMessage } from "@/lib/api-client"

const OAUTH_NOTICES: Record<string, string> = {
  denied: "You cancelled the GitHub authorization.",
  expired: "The GitHub authorization expired. Please try again.",
  not_configured: "GitHub integration is not configured on this server.",
  failed: "Failed to connect to GitHub. Please try again.",
}

function ImportForm({ onNotice }: { onNotice: string | null }) {
  const router = useRouter()
  const status = useGithubStatus(true)
  const connected = Boolean(status.data?.connected)
  const repos = useGithubRepos(connected)
  const importRepo = useImportFromGithub()
  const [repo, setRepo] = React.useState("")
  const [branch, setBranch] = React.useState("")
  const repoNames = React.useMemo(() => repos.data?.repos.map((r) => r.full_name) ?? [], [repos.data])

  if (status.isPending) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> Checking GitHub…
      </p>
    )
  }
  if (!status.data?.configured) return <p className="text-sm text-muted-foreground">GitHub isn&apos;t set up on this server.</p>

  if (!connected) {
    return (
      <div className="space-y-3">
        {onNotice && <p className="text-sm text-destructive">{onNotice}</p>}
        <p className="text-sm text-muted-foreground">Connect your GitHub account to bring in a repository.</p>
        <Button onClick={() => window.location.assign("/api/github/connect")}>
          <Github /> Connect GitHub
        </Button>
      </div>
    )
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        importRepo.mutate({ repo, ...(branch.trim() ? { branch: branch.trim() } : {}) }, { onSuccess: (projectId) => router.push(`/workspace/${projectId}`) })
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="import-repo">Repository</Label>
        {/* Typing filters the list; text that isn't in it still works, for a repository the list doesn't show. */}
        <Combobox items={repoNames} inputValue={repo} onInputValueChange={setRepo} onValueChange={(name) => typeof name === "string" && setRepo(name)}>
          <ComboboxInput id="import-repo" placeholder="owner/name" autoComplete="off" />
          <ComboboxContent>
            <ComboboxEmpty>{repos.isPending ? "Loading your repositories…" : "No match. Type owner/name to import another repository."}</ComboboxEmpty>
            <ComboboxList className="max-h-60">
              {(name: string) => (
                <ComboboxItem key={name} value={name}>
                  {name}
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="import-branch">Branch (optional)</Label>
        <Input id="import-branch" placeholder="The repository's default branch" value={branch} onChange={(e) => setBranch(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">
        Works for repositories you pushed from Tendril. The app's code comes from the repository, including edits made on GitHub, and is checked
        like any other build. Store settings (icon, privacy URL) and backend connections aren&apos;t imported.
      </p>
      {importRepo.isError && (
        <Alert variant="destructive">
          <AlertDescription className="whitespace-pre-wrap text-xs">{getApiErrorMessage(importRepo.error, "We couldn't import that repository.")}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={!repo.trim() || importRepo.isPending || importRepo.isSuccess}>
        {(importRepo.isPending || importRepo.isSuccess) && <Spinner className="mr-1 size-3.5" />}
        Import
      </Button>
    </form>
  )
}

/** "Import from GitHub": a button and its dialog. Reopens itself when the GitHub sign-in returns to the home page. */
export function ImportFromGithub() {
  const [open, setOpen] = React.useState(false)
  const [notice, setNotice] = React.useState<string | null>(null)

  React.useEffect(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get("github")
    if (!result) return
    const reason = url.searchParams.get("reason")
    for (const k of ["github", "reason"]) url.searchParams.delete(k)
    window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    if (result !== "connected") setNotice(OAUTH_NOTICES[reason ?? "failed"] ?? OAUTH_NOTICES.failed)
    setOpen(true)
  }, [])

  return (
    <>
      <Button variant="outline" className="h-11 rounded-(--r-sm) px-6 text-base" onClick={() => setOpen(true)}>
        <Github /> Import
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-4 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Import from GitHub</DialogTitle>
            <DialogDescription>Turn a repository you exported from Tendril back into a project.</DialogDescription>
          </DialogHeader>
          {open && <ImportForm onNotice={notice} />}
        </DialogContent>
      </Dialog>
    </>
  )
}
