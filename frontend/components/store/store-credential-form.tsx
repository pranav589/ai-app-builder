"use client"

import * as React from "react"
import { FileUp } from "lucide-react"

import type { StoreCredentialKind, StoreCredentialView } from "@app/shared/api-types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useSaveStoreCredential } from "@/hooks/use-store-credentials"
import { getApiErrorMessage } from "@/lib/api-client"

const HELP: Record<StoreCredentialKind, { text: string; href: string; link: string }> = {
  apple_asc_key: {
    text: "In App Store Connect, open Users and Access → Integrations, create a team key with the Admin role, and download its .p8 file (Apple lets you download it once).",
    href: "https://github.com/expo/fyi/blob/main/creating-asc-api-key.md",
    link: "Expo's step-by-step guide",
  },
  google_play_sa: {
    text: "Create a service account in Google Cloud, download a JSON key for it, and invite its email in Play Console (Users and permissions) with release permissions.",
    href: "https://docs.expo.dev/submit/android/",
    link: "Expo's Android submit guide",
  },
}

/** Reads a picked key file into a text field. */
function FilePicker({ accept, onText }: { accept: string; onText: (text: string) => void }) {
  const input = React.useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (file) onText(await file.text())
          e.target.value = ""
        }}
      />
      <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => input.current?.click()}>
        <FileUp className="size-3" /> Choose file
      </Button>
    </>
  )
}

/** Adds an App Store Connect key or a Google Play service account. Tendril checks it with Apple or Google first. */
export function StoreCredentialForm({ kind, onSaved }: { kind: StoreCredentialKind; onSaved?: (credential: StoreCredentialView) => void }) {
  const save = useSaveStoreCredential()
  const [label, setLabel] = React.useState("")
  const [keyId, setKeyId] = React.useState("")
  const [issuerId, setIssuerId] = React.useState("")
  const [secret, setSecret] = React.useState("")
  const help = HELP[kind]
  const apple = kind === "apple_asc_key"

  function submit(e: React.FormEvent) {
    e.preventDefault()
    save.mutate(apple ? { kind, label, keyId, issuerId, p8: secret } : { kind, label, json: secret }, {
      onSuccess: (credential) => {
        setKeyId("")
        setIssuerId("")
        setSecret("")
        setLabel("")
        onSaved?.(credential)
      },
    })
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {help.text}{" "}
        <a href={help.href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline-offset-4 hover:underline">
          {help.link}
        </a>
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor={`${kind}-label`}>Name (optional)</Label>
        <Input id={`${kind}-label`} value={label} maxLength={60} placeholder={apple ? "My App Store key" : "My Play service account"} onChange={(e) => setLabel(e.target.value)} />
      </div>
      {apple && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="asc-key-id">Key ID</Label>
            <Input id="asc-key-id" value={keyId} placeholder="ABC123DEFG" onChange={(e) => setKeyId(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="asc-issuer-id">Issuer ID</Label>
            <Input id="asc-issuer-id" value={issuerId} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" onChange={(e) => setIssuerId(e.target.value)} />
          </div>
        </div>
      )}
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor={`${kind}-secret`}>{apple ? "Key file (.p8)" : "Key file (.json)"}</Label>
          <FilePicker accept={apple ? ".p8" : ".json,application/json"} onText={setSecret} />
        </div>
        <Textarea
          id={`${kind}-secret`}
          rows={4}
          value={secret}
          spellCheck={false}
          className="font-mono text-xs"
          placeholder={apple ? "-----BEGIN PRIVATE KEY-----" : '{ "type": "service_account", … }'}
          onChange={(e) => setSecret(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">Stored encrypted. It's only used to upload your builds, and you can delete it any time.</p>
      </div>
      {save.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getApiErrorMessage(save.error, "We couldn't save the key.")}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" size="sm" disabled={save.isPending || !secret.trim() || (apple && (!keyId.trim() || !issuerId.trim()))}>
        {save.isPending && <Spinner className="mr-1 size-3" />}
        Check and save
      </Button>
    </form>
  )
}
