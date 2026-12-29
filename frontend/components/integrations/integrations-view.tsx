"use client"

import * as React from "react"
import { Search } from "lucide-react"

import type { IntegrationsView } from "@app/shared/api-types"
import { isBackendProviderId, providerInfo } from "@app/shared/app-backend/providers"
import { useAuth } from "@/components/auth/auth-provider"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useIntegrations } from "@/hooks/use-integrations"
import { useMyProjects } from "@/hooks/use-my-projects"
import { getApiErrorMessage } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import { CATALOG, CATEGORIES, LIVE_COUNT } from "./catalog"
import { IntegrationCard } from "./integration-card"
import { IntegrationDetails } from "./integration-details"

const REASONS: Record<string, string> = {
  denied: "You cancelled on the other side, so nothing was connected.",
  expired: "That took too long. Try connecting again.",
  not_configured: "This one isn't set up on this server yet.",
}

/** GitHub and the backend providers send people back here with the outcome in the query; it's read once and taken off the address. */
function useConnectOutcome(): string | null {
  const [message, setMessage] = React.useState<string | null>(null)
  React.useEffect(() => {
    const url = new URL(window.location.href)
    const provider = url.searchParams.get("provider")
    const name = url.searchParams.has("github") ? "GitHub" : isBackendProviderId(provider) ? providerInfo(provider).label : null
    const result = url.searchParams.get("github") ?? url.searchParams.get("backend")
    if (!name || !result) return
    setMessage(result === "connected" ? `${name} is connected.` : (REASONS[url.searchParams.get("reason") ?? ""] ?? `${name} couldn't be connected. Try again.`))
    for (const k of ["github", "backend", "provider", "services", "reason"]) url.searchParams.delete(k)
    window.history.replaceState(null, "", url.toString())
  }, [])
  return message
}

function ConnectedCount({ connected }: { connected: number | null }) {
  return (
    <div className="min-w-64 rounded-(--r-lg) border border-border bg-card px-5.5 py-5">
      <p className="flex items-baseline gap-2">
        <span className="text-[40px] font-medium tracking-[-0.03em]">{connected ?? "–"}</span>
        <span className="text-[15px] text-muted-foreground">of {LIVE_COUNT} available connected</span>
      </p>
      <div className="mt-3.5 h-1.5 overflow-hidden rounded-full bg-accent">
        <div className="h-full rounded-full bg-[linear-gradient(90deg,#c3d2c1,var(--action))] transition-[width] duration-500" style={{ width: `${((connected ?? 0) / LIVE_COUNT) * 100}%` }} />
      </div>
    </div>
  )
}

function Banner() {
  const projects = useMyProjects().data ?? []
  return (
    <section className="mt-10 flex flex-wrap items-center justify-between gap-8 rounded-(--r-lg) px-9 py-8 text-(--stone-ink)" style={{ background: "var(--lit)" }}>
      <div className="max-w-md">
        <h2 className="text-[28px] leading-tight font-medium tracking-[-0.025em]">Connect once. Use in every app.</h2>
        <p className="mt-2.5 text-[15px] leading-relaxed text-[#262626]">Tendril keeps your access safe on the server. A project uses an account only once you set it up there.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3.5" aria-hidden>
        <div className="flex flex-col gap-2">
          {CATALOG.filter((e) => e.live).map((e) => (
            <span key={e.id} className="rounded-full bg-[rgba(28,28,28,.9)] px-4 py-2 text-[13px] font-medium text-foreground">{e.name}</span>
          ))}
        </div>
        <svg width="72" height="90" viewBox="0 0 72 90" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M0 14C36 14 36 45 72 45M0 45H72M0 76C36 76 36 45 72 45" />
        </svg>
        <div className="min-w-40 rounded-2xl bg-background px-5 py-4 text-foreground">
          <p className="font-mono text-[11px] tracking-[0.12em] text-primary uppercase">Your projects</p>
          <p className="mt-2 text-sm leading-relaxed">
            {projects.length ? projects.slice(0, 3).map((p) => <span key={p.id} className="block max-w-44 truncate">{p.name}</span>) : "Your next app"}
          </p>
        </div>
      </div>
    </section>
  )
}

export function IntegrationsView() {
  const { user, isPending, openAuthDialog } = useAuth()
  const integrations = useIntegrations()
  const outcome = useConnectOutcome()
  const [category, setCategory] = React.useState<(typeof CATEGORIES)[number]>("All")
  const [query, setQuery] = React.useState("")
  const [selectedId, setSelectedId] = React.useState(CATALOG[0].id)

  const statusOf = (id: string) => integrations.data?.accounts[id as keyof IntegrationsView["accounts"]]
  const needle = query.trim().toLowerCase()
  const shown = CATALOG.filter((e) => (category === "All" || e.category === category) && (!needle || `${e.name} ${e.summary}`.toLowerCase().includes(needle)))
  const selected = CATALOG.find((e) => e.id === selectedId) ?? CATALOG[0]
  const connected = integrations.data ? Object.values(integrations.data.accounts).filter((s) => s.connected).length : null

  return (
    <main className="relative mx-auto w-full max-w-7xl px-6 pt-10 pb-24 lg:px-10">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-130 bg-[radial-gradient(70%_60%_at_50%_0%,color-mix(in_oklch,var(--action),transparent_84%),transparent_70%)]" />

      <section className="flex flex-wrap items-end justify-between gap-8">
        <div className="max-w-155">
          <p className="font-mono text-xs tracking-[0.14em] text-primary uppercase">Workspace</p>
          <h1 className="mt-3.5 text-5xl leading-none font-medium tracking-[-0.035em] sm:text-[56px]">Integrations</h1>
          <p className="mt-4.5 text-lg leading-relaxed text-muted-foreground">Connect your accounts once. Then any project can use them, with no keys to paste and no setup per app.</p>
        </div>
        {user && <ConnectedCount connected={connected} />}
      </section>

      {outcome && <p role="status" className="mt-8 rounded-(--r-md) border border-primary/35 bg-card px-4 py-3 text-sm">{outcome}</p>}

      <Banner />

      {!isPending && !user ? (
        <div className="mt-14 flex flex-col items-center gap-4 rounded-(--r-lg) border border-dashed border-border py-16 text-center">
          <p className="text-lg font-medium">Sign in to connect your accounts</p>
          <Button className="h-11 px-6" onClick={() => openAuthDialog()}>Sign in</Button>
        </div>
      ) : (
        <section className="mt-14 flex flex-wrap items-start gap-8">
          <div className="min-w-0 flex-[999_1_600px]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="group" aria-label="Category" className="flex flex-wrap gap-2">
                {CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={c === category}
                    onClick={() => setCategory(c)}
                    className={cn(
                      "rounded-full border px-4 py-2.25 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      c === category ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <label className="flex h-10 min-w-55 items-center gap-2.5 rounded-(--r-md) border border-border bg-card px-3.5">
                <Search className="size-4 text-muted-foreground" aria-hidden />
                <span className="sr-only">Search integrations</span>
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search integrations" className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
              </label>
            </div>

            {integrations.isError ? (
              <div className="mt-6 flex flex-col items-center gap-3 rounded-(--r-lg) border border-dashed border-border py-12 text-center">
                <p className="text-sm">{getApiErrorMessage(integrations.error, "We couldn't load your integrations.")}</p>
                <Button variant="outline" onClick={() => void integrations.refetch()}>Try again</Button>
              </div>
            ) : shown.length === 0 ? (
              <p className="mt-6 rounded-(--r-lg) border border-dashed border-border py-12 text-center text-sm text-muted-foreground">Nothing matches “{query.trim()}”.</p>
            ) : (
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {shown.map((entry) =>
                  integrations.isPending && entry.live ? (
                    <Skeleton key={entry.id} className="h-56 rounded-(--r-lg)" />
                  ) : (
                    <IntegrationCard key={entry.id} entry={entry} status={statusOf(entry.id)} selected={entry.id === selected.id} onSelect={() => setSelectedId(entry.id)} />
                  ),
                )}
              </div>
            )}
          </div>

          <div className="max-w-110 min-w-75 flex-[1_1_360px]">
            <IntegrationDetails entry={selected} status={statusOf(selected.id)} pushApps={integrations.data?.pushApps} onConnected={() => void integrations.refetch()} />
          </div>
        </section>
      )}
    </main>
  )
}
