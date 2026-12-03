"use client"

import * as React from "react"
import { useMutation } from "@tanstack/react-query"
import { AlertCircle, Eye, EyeOff, Gift, MailCheck, Sparkles } from "lucide-react"

import {
  validateEmail,
  validateName,
  validatePassword,
  type AuthField,
  type FieldErrors,
} from "@app/shared/auth-validation"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import type { AuthMode, AuthUser } from "@/components/auth/auth-provider"
import { apiClient, getApiErrorData, getApiErrorMessage } from "@/lib/api-client"

type Props = {
  open: boolean
  mode: AuthMode
  onModeChange: (mode: AuthMode) => void
  onClose: () => void
  onSuccess: (user: AuthUser) => void
}

export function AuthDialog({ open, mode, onModeChange, onClose, onSuccess }: Props) {
  const [busy, setBusy] = React.useState(false)

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="gap-6 rounded-3xl p-8 sm:max-w-md">
        {/* Remount per mode so every attempt starts from a clean form. */}
        <AuthForm
          key={mode}
          mode={mode}
          onBusyChange={setBusy}
          onModeChange={onModeChange}
          onSuccess={onSuccess}
        />
      </DialogContent>
    </Dialog>
  )
}

function AuthForm({
  mode,
  onBusyChange,
  onModeChange,
  onSuccess,
}: Pick<Props, "mode" | "onModeChange" | "onSuccess"> & {
  onBusyChange?: (busy: boolean) => void
}) {
  const isSignUp = mode === "sign-up"
  const [values, setValues] = React.useState({ name: "", email: "", password: "" })
  const [errors, setErrors] = React.useState<FieldErrors>({})
  const [formError, setFormError] = React.useState<string | null>(null)
  const [confirmationSentTo, setConfirmationSentTo] = React.useState<string | null>(null)

  const authMutation = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const res = await apiClient.post<{ user?: AuthUser; confirmationSent?: true; fieldErrors?: FieldErrors; error?: string }>(
        `/api/auth/${mode}`,
        body
      )
      return res.data
    },
    onSuccess: (data) => {
      // With email confirmation on, sign-up makes the account but signs no one in until the emailed link is followed.
      if (data.user) onSuccess(data.user)
      else if (data.confirmationSent) setConfirmationSentTo(values.email.trim())
    },
    onError: (err) => {
      const data = getApiErrorData<{ fieldErrors?: FieldErrors; error?: string }>(err)
      if (data?.fieldErrors) {
        setErrors(data.fieldErrors)
        focusFirstError(data.fieldErrors)
      }
      setFormError(getApiErrorMessage(err))
    },
  })

  const busy = authMutation.isPending

  React.useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])

  const [showPassword, setShowPassword] = React.useState(false)
  const nameRef = React.useRef<HTMLInputElement>(null)
  const emailRef = React.useRef<HTMLInputElement>(null)
  const passwordRef = React.useRef<HTMLInputElement>(null)
  const refs = { name: nameRef, email: emailRef, password: passwordRef }

  const validators: Record<AuthField, (v: string) => string | undefined> = {
    name: validateName,
    email: validateEmail,
    password: (v) => validatePassword(v, mode),
  }

  const setField = (field: AuthField, value: string) => {
    setValues((v) => ({ ...v, [field]: value }))
    if (errors[field]) setErrors((e) => ({ ...e, [field]: validators[field](value) }))
  }

  const blurField = (field: AuthField) => {
    if (values[field]) setErrors((e) => ({ ...e, [field]: validators[field](values[field]) }))
  }

  const focusFirstError = (next: FieldErrors) => {
    const first = (["name", "email", "password"] as AuthField[]).find((f) => next[f])
    if (first) refs[first].current?.focus()
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return

    const next: FieldErrors = {
      email: validateEmail(values.email),
      password: validatePassword(values.password, mode),
      ...(isSignUp ? { name: validateName(values.name) } : {}),
    }
    for (const k of Object.keys(next) as AuthField[]) if (!next[k]) delete next[k]
    setErrors(next)
    setFormError(null)
    if (Object.keys(next).length) return focusFirstError(next)

    authMutation.mutate({
      ...(isSignUp ? { name: values.name } : {}),
      email: values.email,
      password: values.password,
    })
  }

  const fieldProps = (field: AuthField) => ({
    id: `auth-${field}`,
    ref: refs[field],
    value: values[field],
    disabled: busy,
    "aria-invalid": Boolean(errors[field]),
    "aria-describedby": errors[field] ? `auth-${field}-error` : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setField(field, e.target.value),
    onBlur: () => blurField(field),
    className: "h-11 rounded-(--r-md) px-3.5 text-base",
  })

  const fieldError = (field: AuthField) =>
    errors[field] ? (
      <p id={`auth-${field}-error`} className="text-sm text-destructive">
        {errors[field]}
      </p>
    ) : null

  if (confirmationSentTo) {
    return (
      <>
        <DialogHeader className="items-center gap-3 text-center">
          <span className="flex size-11 items-center justify-center rounded-(--r-md) bg-primary text-primary-foreground">
            <MailCheck className="size-5" />
          </span>
          <DialogTitle className="text-2xl font-medium tracking-[-0.03em]">Check your email</DialogTitle>
          <DialogDescription className="text-base">
            We sent a confirmation link to <strong className="font-medium text-foreground">{confirmationSentTo}</strong>. Open it, then sign in to claim your free credits.
          </DialogDescription>
        </DialogHeader>
        <Button className="h-11 rounded-(--r-md) text-base" onClick={() => onModeChange("sign-in")}>
          Go to sign in
        </Button>
      </>
    )
  }

  return (
    <>
      <DialogHeader className="items-center gap-3 text-center">
        <span className="flex size-11 items-center justify-center rounded-(--r-md) bg-primary text-primary-foreground">
          <Sparkles className="size-5" />
        </span>
        <DialogTitle className="text-2xl font-medium tracking-[-0.03em]">
          {isSignUp ? "Create your account" : "Welcome back"}
        </DialogTitle>
        <DialogDescription className="text-base">
          {isSignUp
            ? "Sign up to start building mobile apps with AI."
            : "Sign in to keep building where you left off."}
        </DialogDescription>
      </DialogHeader>

      {isSignUp && (
        <div className="flex items-center gap-2 rounded-(--r-md) bg-muted px-3.5 py-2.5 text-sm">
          <Gift className="size-4 shrink-0 text-primary" />
          <span>
            Get <strong className="font-medium">30 free credits</strong> when you join.
          </span>
        </div>
      )}

      {formError && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={handleSubmit} noValidate className="grid gap-4">
        {isSignUp && (
          <div className="grid gap-1.5">
            <Label htmlFor="auth-name">Name</Label>
            <Input {...fieldProps("name")} autoComplete="name" placeholder="Ada Lovelace" autoFocus />
            {fieldError("name")}
          </div>
        )}

        <div className="grid gap-1.5">
          <Label htmlFor="auth-email">Email</Label>
          <Input
            {...fieldProps("email")}
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            autoFocus={!isSignUp}
          />
          {fieldError("email")}
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="auth-password">Password</Label>
          <div className="relative">
            <Input
              {...fieldProps("password")}
              type={showPassword ? "text" : "password"}
              autoComplete={isSignUp ? "new-password" : "current-password"}
              placeholder={isSignUp ? "At least 8 characters" : "Your password"}
              className="h-11 rounded-(--r-md) pr-11 pl-3.5 text-base"
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          {fieldError("password")}
        </div>

        <Button type="submit" disabled={busy} className="mt-1 h-11 rounded-(--r-md) text-base">
          {authMutation.isPending ? (
            <>
              <Spinner /> {isSignUp ? "Creating account…" : "Signing in…"}
            </>
          ) : isSignUp ? (
            "Create account"
          ) : (
            "Sign in"
          )}
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        {isSignUp ? "Already have an account?" : "New here?"}{" "}
        <button
          type="button"
          disabled={busy}
          onClick={() => onModeChange(isSignUp ? "sign-in" : "sign-up")}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          {isSignUp ? "Sign in" : "Create an account"}
        </button>
      </p>
    </>
  )
}
