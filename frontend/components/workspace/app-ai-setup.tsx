"use client"

import * as React from "react"

import type { AppAiView } from "@app/shared/api-types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { useClearAppAi, useSetAppAi } from "@/hooks/use-app-ai"
import { getApiErrorMessage } from "@/lib/api-client"
import { cn } from "@/lib/utils"

const DEFAULT_CAP = 20

/** Choosing the AI the app's server side uses: Tendril's, paid from credits with a daily cap, or the creator's own provider. */
export function AppAiSetup({ projectId, view }: { projectId: string; view: AppAiView }) {
  const [source, setSource] = React.useState<"tendril" | "own">(view.source ?? (view.tendrilAvailable ? "tendril" : "own"))
  const [cap, setCap] = React.useState(String(view.dailyCap ?? DEFAULT_CAP))
  const [apiKey, setApiKey] = React.useState("")
  const [baseUrl, setBaseUrl] = React.useState("")
  const [model, setModel] = React.useState("")
  const save = useSetAppAi(projectId)
  const clear = useClearAppAi(projectId)
  const busy = save.isPending || clear.isPending
  const error = save.error ?? clear.error
  const keySet = view.source === "own"

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (source === "tendril") save.mutate({ source, dailyCap: Number(cap) })
    else save.mutate({ source, apiKey: apiKey.trim() || undefined, baseUrl: baseUrl.trim() || undefined, model: model.trim() || undefined }, { onSuccess: () => setApiKey("") })
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Which AI">
        {(
          [
            ["tendril", "Tendril AI", "Paid from your credits"],
            ["own", "Your own key", "Any OpenAI-compatible provider"],
          ] as const
        ).map(([id, name, note]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={source === id}
            disabled={id === "tendril" && !view.tendrilAvailable}
            onClick={() => setSource(id)}
            className={cn("rounded-(--r-sm) border px-3 py-2 text-left text-sm disabled:opacity-50", source === id ? "border-primary bg-background" : "border-border")}
          >
            <span className="block font-medium">{name}</span>
            <span className="block text-xs text-muted-foreground">{note}</span>
          </button>
        ))}
      </div>

      {source === "tendril" ? (
        <div className="space-y-1.5">
          <Label htmlFor="ai-cap">Most credits a day</Label>
          <Input id="ai-cap" type="number" min={1} max={500} value={cap} onChange={(e) => setCap(e.target.value)} className="h-8 w-28 text-sm" />
          <p className="text-xs text-muted-foreground">
            Each answer costs a fraction of a credit, charged as it adds up. When the app reaches the limit, its AI stops until the next day (UTC).
            {view.source === "tendril" && ` Used today: ${view.spentToday} credits.`}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="ai-key">API key</Label>
            <Input id="ai-key" type="password" autoComplete="off" spellCheck={false} placeholder={keySet ? "Set: leave empty to keep it" : "Paste the key"} value={apiKey} onChange={(e) => setApiKey(e.target.value)} className="h-8 text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-base">Base URL (optional)</Label>
            <Input id="ai-base" type="url" spellCheck={false} placeholder={view.baseUrlSet ? "Set: leave empty to keep it" : "https://api.openai.com/v1"} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="h-8 text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-model">Model (optional)</Label>
            <Input id="ai-model" spellCheck={false} placeholder={view.modelSet ? "Set: leave empty to keep it" : "gpt-4o-mini"} value={model} onChange={(e) => setModel(e.target.value)} className="h-8 text-sm" />
          </div>
          <p className="text-xs text-muted-foreground">
            The key goes straight to this app&apos;s {view.provider ?? "backend"} project. Tendril keeps no copy, and the app never sees it. Empty fields keep what is set; Turn off clears everything.
          </p>
        </div>
      )}

      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || (source === "own" && !keySet && !apiKey.trim())}>
          {save.isPending ? <Spinner /> : "Save"}
        </Button>
        {view.source && (
          <Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => clear.mutate()}>
            {clear.isPending ? <Spinner /> : "Turn off"}
          </Button>
        )}
      </div>
      {!view.tendrilAvailable && <p className="text-xs text-muted-foreground">Tendril AI isn&apos;t available from this server yet.</p>}
      {error && <p className="text-xs text-destructive">{getApiErrorMessage(error, "That didn't work. Try again.")}</p>}
    </form>
  )
}
