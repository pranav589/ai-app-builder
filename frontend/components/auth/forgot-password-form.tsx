"use client"

import * as React from "react"
import { useMutation } from "@tanstack/react-query"
import { AlertCircle, KeyRound, MailCheck } from "lucide-react"

import { validateEmail } from "@app/shared/auth-validation"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { apiClient, getApiErrorMessage } from "@/lib/api-client"

type Props = {
  initialEmail: string
  onBack: () => void
  onBusyChange: (busy: boolean) => void
}

export function ForgotPasswordForm({ initialEmail, onBack, onBusyChange }: Props) {
  const [email, setEmail] = React.useState(initialEmail)
  const [error, setError] = React.useState<string | null>(null)
  const [sentTo, setSentTo] = React.useState<string | null>(null)

  const forgot = useMutation({
    mutationFn: (address: string) => apiClient.post("/api/auth/forgot", { email: address }),
    onSuccess: (_data, address) => setSentTo(address),
    onError: (err) => setError(getApiErrorMessage(err)),
  })

  React.useEffect(() => {
    onBusyChange(forgot.isPending)
  }, [forgot.isPending, onBusyChange])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (forgot.isPending) return
    const invalid = validateEmail(email)
    setError(invalid ?? null)
    if (!invalid) forgot.mutate(email.trim())
  }

  if (sentTo) {
    return (
      <>
        <DialogHeader className="items-center gap-3 text-center">
          <span className="flex size-11 items-center justify-center rounded-(--r-md) bg-primary text-primary-foreground">
            <MailCheck className="size-5" />
          </span>
          <DialogTitle className="text-2xl font-medium tracking-[-0.03em]">Check your email</DialogTitle>
          <DialogDescription className="text-base">
            If <strong className="font-medium text-foreground">{sentTo}</strong> has an account, a reset link is on its way. Open it in this browser.
          </DialogDescription>
        </DialogHeader>
        <Button className="h-11 rounded-(--r-md) text-base" onClick={onBack}>
          Back to sign in
        </Button>
      </>
    )
  }

  return (
    <>
      <DialogHeader className="items-center gap-3 text-center">
        <span className="flex size-11 items-center justify-center rounded-(--r-md) bg-primary text-primary-foreground">
          <KeyRound className="size-5" />
        </span>
        <DialogTitle className="text-2xl font-medium tracking-[-0.03em]">Reset your password</DialogTitle>
        <DialogDescription className="text-base">Enter your email and we will send you a link to choose a new one.</DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} noValidate className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="forgot-email">Email</Label>
          <Input
            id="forgot-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            autoFocus
            value={email}
            disabled={forgot.isPending}
            aria-invalid={Boolean(error)}
            onChange={(e) => setEmail(e.target.value)}
            className="h-11 rounded-(--r-md) px-3.5 text-base"
          />
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" disabled={forgot.isPending} className="h-11 rounded-(--r-md) text-base">
          {forgot.isPending ? (
            <>
              <Spinner /> Sending…
            </>
          ) : (
            "Send reset link"
          )}
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        <button
          type="button"
          disabled={forgot.isPending}
          onClick={onBack}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Back to sign in
        </button>
      </p>
    </>
  )
}
