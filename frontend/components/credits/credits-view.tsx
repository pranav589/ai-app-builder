"use client"

import { Gift, Hammer, Image as ImageIcon, Plus, Sparkles } from "lucide-react"

import type { CreditLedgerEntry } from "@app/shared/api-types"
import { useAuth } from "@/components/auth/auth-provider"
import { CreditPackList } from "@/components/credits/buy-credits-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useBuyCredits } from "@/hooks/use-buy-credits"
import { useCreditLedger } from "@/hooks/use-credit-ledger"
import { getApiErrorMessage } from "@/lib/api-client"

const KINDS = {
  signup: { Icon: Gift, label: () => "Free credits for joining" },
  topup: { Icon: Plus, label: () => "Credits added" },
  usage: { Icon: Hammer, label: (e: CreditLedgerEntry) => e.projectName ?? "A deleted project" },
  images: { Icon: ImageIcon, label: (e: CreditLedgerEntry) => (e.projectId ? `AI photos for ${e.projectName ?? "a deleted project"}` : "AI image in the editor") },
  app_ai: { Icon: Sparkles, label: (e: CreditLedgerEntry) => `AI used by ${e.projectName ?? "a deleted app"}` },
}

function TopUp() {
  const buy = useBuyCredits()
  return (
    <section className="rounded-(--r-lg) border border-border bg-card p-6">
      <h2 className="text-xl font-medium tracking-[-0.02em]">Top up</h2>
      <p className="mt-1.5 mb-5 text-sm leading-relaxed text-muted-foreground">Credits never expire. The bigger packs add bonus credits.</p>
      <CreditPackList disabled={buy.isPending} onPick={(pack) => buy.mutate(pack)} />
      {buy.isError && <p className="mt-3 text-sm text-destructive">{getApiErrorMessage(buy.error, "The payment couldn't be started.")}</p>}
      {buy.isSuccess && buy.data && <p role="status" className="mt-3 text-sm text-primary">Credits added.</p>}
    </section>
  )
}

function History() {
  const ledger = useCreditLedger()
  const entries = ledger.data?.pages.flatMap((p) => p.entries) ?? []

  return (
    <section className="rounded-(--r-lg) border border-border bg-card p-6">
      <h2 className="text-xl font-medium tracking-[-0.02em]">History</h2>
      {ledger.isPending ? (
        <p className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <Spinner /> Loading…
        </p>
      ) : ledger.isError ? (
        <p className="py-12 text-center text-sm text-destructive">{getApiErrorMessage(ledger.error, "We couldn't load your credit history.")}</p>
      ) : entries.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Nothing yet. Your credit history will show up here.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {entries.map((e) => {
            const { Icon, label } = KINDS[e.kind]
            return (
              <li key={e.id} className="flex items-center gap-3 py-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{label(e)}</span>
                  <span className="block text-xs text-muted-foreground">{new Date(e.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
                </span>
                <span className={e.amount > 0 ? "text-sm font-medium text-primary" : "text-sm font-medium"}>{e.amount > 0 ? `+${e.amount}` : e.amount}</span>
              </li>
            )
          })}
        </ul>
      )}
      {ledger.hasNextPage && (
        <Button variant="outline" className="mt-4 w-full" disabled={ledger.isFetchingNextPage} onClick={() => ledger.fetchNextPage()}>
          {ledger.isFetchingNextPage ? <Spinner /> : "Show older"}
        </Button>
      )}
    </section>
  )
}

export function CreditsView() {
  const { user, isPending, openAuthDialog } = useAuth()

  return (
    <main className="relative mx-auto w-full max-w-7xl px-6 pt-10 pb-24 lg:px-10">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-130 bg-[radial-gradient(70%_60%_at_50%_0%,color-mix(in_oklch,var(--action),transparent_84%),transparent_70%)]" />

      <section className="flex flex-wrap items-end justify-between gap-8">
        <div className="max-w-155">
          <p className="font-mono text-xs tracking-[0.14em] text-primary uppercase">Workspace</p>
          <h1 className="mt-3.5 text-5xl leading-none font-medium tracking-[-0.035em] sm:text-[56px]">Credits</h1>
          <p className="mt-4.5 text-lg leading-relaxed text-muted-foreground">Planning chats, builds and AI-made photos use credits. Repair attempts, failed runs and photos that fail are free.</p>
        </div>
        {user && (
          <div className="min-w-64 rounded-(--r-lg) border border-border bg-card px-5.5 py-5">
            <p className="flex items-baseline gap-2">
              <span className="text-[40px] font-medium tracking-[-0.03em]">{user.credits}</span>
              <span className="text-[15px] text-muted-foreground">{user.credits === 1 ? "credit" : "credits"} left</span>
            </p>
          </div>
        )}
      </section>

      {!isPending && !user ? (
        <div className="mt-14 flex flex-col items-center gap-4 rounded-(--r-lg) border border-dashed border-border py-16 text-center">
          <p className="text-lg font-medium">Sign in to see your credits</p>
          <Button className="h-11 px-6" onClick={() => openAuthDialog()}>Sign in</Button>
        </div>
      ) : user ? (
        <div className="mt-14 flex flex-wrap items-start gap-8">
          <div className="max-w-110 min-w-75 flex-[1_1_360px]">
            <TopUp />
          </div>
          <div className="min-w-0 flex-[999_1_520px]">
            <History />
          </div>
        </div>
      ) : null}
    </main>
  )
}
