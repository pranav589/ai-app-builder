"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "@tanstack/react-query"
import { AlertCircle } from "lucide-react"

import { validatePassword } from "@app/shared/auth-validation"
import { useAuth } from "@/components/auth/auth-provider"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { apiClient, getApiErrorMessage } from "@/lib/api-client"

/** Where the emailed reset link lands: Supabase puts a one-time code in the query, which the backend redeems with the verifier it set in the browser that asked for the reset. */
export default function ResetPasswordPage() {
  const router = useRouter()
  const { refreshUser } = useAuth()
  const [code, setCode] = React.useState<string | null>(null)
  const [linkError, setLinkError] = React.useState<string | null>(null)
  const [password, setPassword] = React.useState("")
  const [fieldError, setFieldError] = React.useState<string | null>(null)
  const [formError, setFormError] = React.useState<string | null>(null)

  // Strict Mode runs effects twice in dev; the second run would find the query already stripped.
  const read = React.useRef(false)
  React.useEffect(() => {
    if (read.current) return
    read.current = true
    const query = new URLSearchParams(window.location.search)
    // Supabase reports a bad or expired link in the fragment (#error_description=...), a good one in the query.
    const fragment = new URLSearchParams(window.location.hash.slice(1))
    // Don't leave the code in the address bar or the browser history.
    window.history.replaceState(null, "", window.location.pathname)
    const found = query.get("code")
    if (found) setCode(found)
    else {
      const seen = [...query.keys(), ...[...fragment.keys()].map((k) => `#${k}`)]
      const reason = query.get("error_description") ?? fragment.get("error_description") ?? "This reset link is missing or has expired."
      setLinkError(`${reason} (received: ${seen.length ? seen.join(", ") : "no parameters"})`)
    }
  }, [])

  const reset = useMutation({
    mutationFn: (body: { code: string; password: string }) => apiClient.post("/api/auth/reset", body),
    onSuccess: async () => {
      await refreshUser()
      router.replace("/")
    },
    onError: (err) => setFormError(getApiErrorMessage(err, "We couldn't reset your password. Request a new link.")),
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!code || reset.isPending) return
    const invalid = validatePassword(password, "sign-up")
    setFieldError(invalid ?? null)
    setFormError(null)
    if (!invalid) reset.mutate({ code, password })
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      {linkError ? (
        <div className="max-w-sm text-center">
          <p className="text-base">{linkError}</p>
          <a href="/" className="mt-3 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline">
            Back to home
          </a>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="grid w-full max-w-sm gap-4">
          <h1 className="text-2xl font-medium tracking-[-0.03em]">Choose a new password</h1>
          {formError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="reset-password">New password</Label>
            <Input
              id="reset-password"
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters"
              autoFocus
              value={password}
              disabled={reset.isPending}
              aria-invalid={Boolean(fieldError)}
              onChange={(e) => {
                setPassword(e.target.value)
                if (fieldError) setFieldError(validatePassword(e.target.value, "sign-up") ?? null)
              }}
              className="h-11 rounded-(--r-md) px-3.5 text-base"
            />
            {fieldError && <p className="text-sm text-destructive">{fieldError}</p>}
          </div>
          <Button type="submit" disabled={!code || reset.isPending} className="h-11 rounded-(--r-md) text-base">
            {reset.isPending ? (
              <>
                <Spinner /> Saving…
              </>
            ) : (
              "Set password and sign in"
            )}
          </Button>
        </form>
      )}
    </main>
  )
}
