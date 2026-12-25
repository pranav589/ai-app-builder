"use client"

import { Gift, Hammer, Image as ImageIcon, Plus } from "lucide-react"

import type { CreditLedgerEntry } from "@app/shared/api-types"
import { BuyCreditsButton } from "@/components/credits/buy-credits-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { useCreditLedger } from "@/hooks/use-credit-ledger"
import { getApiErrorMessage } from "@/lib/api-client"

const KINDS = {
  signup: { Icon: Gift, label: () => "Free credits for joining" },
  topup: { Icon: Plus, label: () => "Credits added" },
  usage: { Icon: Hammer, label: (e: CreditLedgerEntry) => e.projectName ?? "A deleted project" },
  images: { Icon: ImageIcon, label: (e: CreditLedgerEntry) => (e.projectId ? `AI photos for ${e.projectName ?? "a deleted project"}` : "AI image in the editor") },
}

export function CreditHistoryDialog({ open, onOpenChange, balance }: { open: boolean; onOpenChange: (open: boolean) => void; balance: number }) {
  const ledger = useCreditLedger(open)
  const entries = ledger.data?.pages.flatMap((p) => p.entries) ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Credits</DialogTitle>
          <DialogDescription>
            You have <strong className="font-medium text-foreground">{balance}</strong> {balance === 1 ? "credit" : "credits"}. Planning chats, builds and AI-made photos use them; repair attempts, failed runs and photos that fail are free.
          </DialogDescription>
        </DialogHeader>
        <BuyCreditsButton />

        {ledger.isPending ? (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Spinner /> Loading…
          </p>
        ) : ledger.isError ? (
          <p className="py-8 text-center text-sm text-destructive">{getApiErrorMessage(ledger.error, "We couldn't load your credit history.")}</p>
        ) : entries.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Nothing yet. Your credit history will show up here.</p>
        ) : (
          <ul className="-mx-1 max-h-96 divide-y divide-border overflow-y-auto px-1">
            {entries.map((e) => {
              const { Icon, label } = KINDS[e.kind]
              return (
                <li key={e.id} className="flex items-center gap-3 py-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{label(e)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {new Date(e.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                  </span>
                  <span className={e.amount > 0 ? "text-sm font-medium text-primary" : "text-sm font-medium"}>
                    {e.amount > 0 ? `+${e.amount}` : e.amount}
                  </span>
                </li>
              )
            })}
          </ul>
        )}

        {ledger.hasNextPage && (
          <Button variant="outline" disabled={ledger.isFetchingNextPage} onClick={() => ledger.fetchNextPage()}>
            {ledger.isFetchingNextPage ? <Spinner /> : "Show older"}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}
