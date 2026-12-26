"use client"

import { Gift, Github, Sparkles } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { rememberAuthReturnPath } from "@/lib/auth-return"

type Props = {
  open: boolean
  onClose: () => void
}

/** lucide has no brand marks, so the Google "G" is drawn here. */
function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
  )
}

const OAUTH_PROVIDERS = [
  { id: "google", label: "Google", Icon: GoogleIcon },
  { id: "github", label: "GitHub", Icon: () => <Github className="size-5" /> },
]

export function AuthDialog({ open, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-6 rounded-3xl p-6 sm:max-w-md sm:p-8">
        <DialogHeader className="items-center gap-3 text-center">
          <span className="flex size-11 items-center justify-center rounded-(--r-md) bg-primary text-primary-foreground">
            <Sparkles className="size-5" />
          </span>
          <DialogTitle className="text-2xl font-medium tracking-[-0.03em]">Start building</DialogTitle>
          <DialogDescription className="text-base">Sign in to build mobile apps with AI and keep going where you left off.</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 rounded-(--r-md) bg-muted px-3.5 py-2.5 text-sm">
          <Gift className="size-4 shrink-0 text-primary" />
          <span>
            Get <strong className="font-medium">30 free credits</strong> when you join.
          </span>
        </div>

        <div className="grid gap-2.5">
          {OAUTH_PROVIDERS.map(({ id, label, Icon }) => (
            <Button
              key={id}
              type="button"
              variant="outline"
              className="h-11 rounded-(--r-md) text-base"
              onClick={() => {
                rememberAuthReturnPath()
                window.location.assign(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/${id}`)
              }}
            >
              <Icon /> Continue with {label}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
