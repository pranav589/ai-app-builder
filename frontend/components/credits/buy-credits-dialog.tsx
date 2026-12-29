"use client"

import * as React from "react"
import { Coins } from "lucide-react"

import { CREDIT_PACKS, type CreditPack } from "@app/shared/credits"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { useBuyCredits } from "@/hooks/use-buy-credits"
import { getApiErrorMessage } from "@/lib/api-client"

/** The top-up packs as buttons; shared by the buy dialog and the Credits page. */
export function CreditPackList({ onPick, disabled = false }: { onPick: (pack: CreditPack) => void; disabled?: boolean }) {
  return (
    <ul className="space-y-2">
      {CREDIT_PACKS.map((pack) => {
        const bonus = pack.credits - pack.rupees
        return (
          <li key={pack.id}>
            <Button variant="outline" disabled={disabled} className="h-auto w-full justify-between py-3" onClick={() => onPick(pack)}>
              <span className="text-left">
                <span className="block font-medium">{pack.credits} credits</span>
                {bonus > 0 && <span className="block text-xs text-primary">includes {bonus} bonus</span>}
              </span>
              <span>₹{pack.rupees}</span>
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

/** A button that opens the credit packs. `onPurchased` runs once the credits are on the account. */
export function BuyCreditsButton({ size = "sm", variant = "default", onPurchased }: { size?: "sm" | "default"; variant?: "default" | "outline"; onPurchased?: () => void }) {
  const [open, setOpen] = React.useState(false)
  const buy = useBuyCredits()

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size={size} variant={variant} />}>
        <Coins /> Buy credits
      </DialogTrigger>
      <DialogContent className="gap-4 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Buy credits</DialogTitle>
          <DialogDescription>Credits never expire. You only pay for work that lands: repair attempts and failed runs are free.</DialogDescription>
        </DialogHeader>
        <CreditPackList
          onPick={(pack) => {
            // Closed first: this dialog's focus trap would otherwise block Razorpay's window, which opens outside it.
            setOpen(false)
            buy.mutate(pack, {
              onError: () => setOpen(true),
              onSuccess: (paid) => {
                if (paid) onPurchased?.()
              },
            })
          }}
        />
        {buy.isError && <p className="text-sm text-destructive">{getApiErrorMessage(buy.error, "The payment couldn't be started.")}</p>}
      </DialogContent>
    </Dialog>
  )
}
