"use client"

import * as React from "react"
import { CheckCircle2, ExternalLink } from "lucide-react"

import type { ServerKeysView } from "@app/shared/api-types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useClearServerKey, useSetServerKey } from "@/hooks/use-server-keys"
import { getApiErrorMessage } from "@/lib/api-client"

type Key = ServerKeysView["keys"][number]

function KeyItem({ projectId, item }: { projectId: string; item: Key }) {
  const [editing, setEditing] = React.useState(!item.set)
  const [value, setValue] = React.useState("")
  const save = useSetServerKey(projectId)
  const clear = useClearServerKey(projectId)
  const busy = save.isPending || clear.isPending
  const error = save.error ?? clear.error

  return (
    <li className="space-y-2 border-t border-border py-3 first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{item.label}</p>
          <p className="font-mono text-xs text-muted-foreground">{item.name}</p>
        </div>
        {item.set && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-primary" /> Set
          </span>
        )}
      </div>
      {(item.help || item.url) && (
        <p className="text-xs text-muted-foreground">
          {item.help}{" "}
          {item.url && (
            <a href={item.url} target="_blank" rel="noreferrer" className="font-medium text-primary underline-offset-4 hover:underline">
              Get a key <ExternalLink className="inline size-3" />
            </a>
          )}
        </p>
      )}
      {editing ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate(
              { name: item.name, value },
              {
                onSuccess: () => {
                  setValue("")
                  setEditing(false)
                },
              }
            )
          }}
        >
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={item.label}
            placeholder="Paste the key"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-8 text-sm"
          />
          <Button type="submit" size="sm" disabled={busy || !value.trim()}>
            {save.isPending ? <Spinner /> : "Save"}
          </Button>
          {item.set && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          )}
        </form>
      ) : (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)}>
            Replace
          </Button>
          <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => clear.mutate(item.name)}>
            {clear.isPending ? <Spinner /> : "Remove"}
          </Button>
        </div>
      )}
      {error && <p className="text-xs text-destructive">{getApiErrorMessage(error, "That didn't work. Try again.")}</p>}
    </li>
  )
}

/** The app's server keys, each set straight into its backend's secret store; Tendril keeps no copy and shows none back. */
export function ServerKeyList({ projectId, keys, provider }: { projectId: string; keys: Key[]; provider: string }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Each key goes straight to this app&apos;s {provider} project. Tendril keeps no copy, and the app never sees it: only its server side does.</p>
      <ul>
        {keys.map((k) => (
          <KeyItem key={k.name} projectId={projectId} item={k} />
        ))}
      </ul>
    </div>
  )
}
