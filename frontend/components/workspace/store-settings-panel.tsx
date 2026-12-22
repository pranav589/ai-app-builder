"use client"

import * as React from "react"
import { AlertCircle, AlertTriangle, CheckCircle2, ImageUp, Lock } from "lucide-react"

import type { StoreSettingsView } from "@app/shared/api-types"
import { PERMISSION_TEXT_MAX, validateBundleId } from "@app/shared/app-project/store-readiness"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useStoreSettings, useUpdateStoreSettings, useUploadStoreImage } from "@/hooks/use-store-settings"
import { getApiErrorMessage } from "@/lib/api-client"
import { PushSetup } from "./push-setup"

/** The "before you build for the stores" list, shown on the Store tab and summarised on the Mobile tab. */
export function ReadinessList({ items }: { items: StoreSettingsView["readiness"] }) {
  if (!items.length) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <CheckCircle2 className="size-4 text-primary" /> Ready for a store build.
      </p>
    )
  }
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li key={item.id} className="flex gap-2 text-sm">
          {item.level === "error" ? <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />}
          <span>{item.message}</span>
        </li>
      ))}
    </ul>
  )
}

/** On the Mobile tab: a nudge to the Store tab while something there is still missing. */
export function StoreReadinessNote({ projectId, onOpenStore }: { projectId: string; onOpenStore: () => void }) {
  const settings = useStoreSettings(projectId)
  const count = settings.data?.readiness.length ?? 0
  if (!count) return null
  return (
    <div className="flex items-start gap-2 rounded-(--r-md) border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
      <span>
        {count === 1 ? "1 thing" : `${count} things`} to set before a store build (icon, privacy URL, permission texts…).{" "}
        <button type="button" onClick={onOpenStore} className="font-medium text-primary underline-offset-4 hover:underline">
          Open Store settings
        </button>
      </span>
    </div>
  )
}

type Draft = {
  displayName: string
  bundleId: string
  privacyUrl: string
  supportUrl: string
  splashBackground: string
  permissionText: Record<string, string>
}

const draftOf = (s: StoreSettingsView): Draft => ({
  displayName: s.displayName ?? "",
  bundleId: s.bundleId,
  privacyUrl: s.privacyUrl ?? "",
  supportUrl: s.supportUrl ?? "",
  splashBackground: s.splashBackground ?? "",
  permissionText: s.permissionText,
})

export function StoreSettingsPanel({ projectId }: { projectId: string }) {
  const settings = useStoreSettings(projectId)

  if (settings.isPending) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Spinner /> Loading store settings…
      </p>
    )
  }
  if (settings.isError) {
    return <p className="py-8 text-sm text-destructive">{getApiErrorMessage(settings.error, "We couldn't load the store settings.")}</p>
  }
  return (
    <div className="grid min-h-0 grid-cols-1 gap-6 overflow-y-auto pr-1 lg:grid-cols-2">
      <StoreSettingsForm projectId={projectId} settings={settings.data} />
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Before you build for the stores</h3>
          <ReadinessList items={settings.data.readiness} />
        </section>
        <ImageUpload projectId={projectId} kind="icon" url={settings.data.iconUrl} label="App icon" help="A 1024×1024 PNG with no transparency." />
        <ImageUpload projectId={projectId} kind="splash" url={settings.data.splashUrl} label="Splash image" help="A PNG shown centred while the app starts." />
        {settings.data.push && <PushSetup projectId={projectId} push={settings.data.push} />}
      </div>
    </div>
  )
}

function StoreSettingsForm({ projectId, settings }: { projectId: string; settings: StoreSettingsView }) {
  // Starts from the saved settings and is reset only by a save, so an image upload (which refreshes `settings`)
  // never throws away what is being typed.
  const [draft, setDraft] = React.useState(() => draftOf(settings))
  const update = useUpdateStoreSettings(projectId)
  const set = <K extends keyof Draft>(field: K, value: Draft[K]) => setDraft((d) => ({ ...d, [field]: value }))
  const bundleIdError = draft.bundleId !== settings.bundleId ? validateBundleId(draft.bundleId.trim()) : undefined
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(settings))

  function save(e: React.FormEvent) {
    e.preventDefault()
    if (bundleIdError) return
    update.mutate(
      {
        displayName: draft.displayName,
        privacyUrl: draft.privacyUrl,
        supportUrl: draft.supportUrl,
        splashBackground: draft.splashBackground,
        permissionText: draft.permissionText,
        ...(draft.bundleId !== settings.bundleId ? { bundleId: draft.bundleId.trim() } : {}),
      },
      { onSuccess: (view) => setDraft(draftOf(view)) }
    )
  }

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <div className="grid gap-1.5">
        <Label htmlFor="store-name">App name on the home screen</Label>
        <Input id="store-name" value={draft.displayName} placeholder={settings.appName} maxLength={30} onChange={(e) => set("displayName", e.target.value)} />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="store-bundle" className="flex items-center gap-1.5">
          Bundle ID {settings.bundleIdLocked && <Lock className="size-3.5 text-muted-foreground" />}
        </Label>
        <Input id="store-bundle" value={draft.bundleId} disabled={settings.bundleIdLocked} aria-invalid={Boolean(bundleIdError)} onChange={(e) => set("bundleId", e.target.value)} />
        <p className={bundleIdError ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {bundleIdError ??
            (settings.bundleIdLocked
              ? "Locked: the stores tie the app to the ID it was first built with."
              : "Used for both iOS and Android. It can't change after the first successful build.")}
        </p>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="store-privacy">Privacy policy URL</Label>
        <Input id="store-privacy" type="url" placeholder="https://" value={draft.privacyUrl} onChange={(e) => set("privacyUrl", e.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="store-support">Support URL</Label>
        <Input id="store-support" type="url" placeholder="https://" value={draft.supportUrl} onChange={(e) => set("supportUrl", e.target.value)} />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="store-splash-bg">Splash background</Label>
        <div className="flex items-center gap-2">
          <input
            aria-label="Pick the splash background colour"
            type="color"
            value={draft.splashBackground || "#ffffff"}
            onChange={(e) => set("splashBackground", e.target.value)}
            className="size-9 cursor-pointer rounded-(--r-sm) border border-border bg-transparent"
          />
          <Input id="store-splash-bg" placeholder="#ffffff" value={draft.splashBackground} onChange={(e) => set("splashBackground", e.target.value)} className="max-w-32" />
        </div>
      </div>

      {settings.permissions.length > 0 && (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Why the app asks for permissions</legend>
          <p className="text-xs text-muted-foreground">iOS shows this text when the app asks. Be specific: Apple rejects vague reasons.</p>
          {settings.permissions.map((p) => (
            <div key={p.id} className="grid gap-1.5">
              <Label htmlFor={`perm-${p.id}`}>{p.label}</Label>
              <Textarea
                id={`perm-${p.id}`}
                rows={2}
                maxLength={PERMISSION_TEXT_MAX}
                placeholder={p.hint}
                value={draft.permissionText[p.id] ?? ""}
                onChange={(e) => set("permissionText", { ...draft.permissionText, [p.id]: e.target.value })}
              />
            </div>
          ))}
        </fieldset>
      )}

      {update.isError && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{getApiErrorMessage(update.error, "We couldn't save the store settings.")}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={!dirty || update.isPending || Boolean(bundleIdError)}>
        {update.isPending ? <Spinner /> : null} Save store settings
      </Button>
    </form>
  )
}

function ImageUpload({ projectId, kind, url, label, help }: { projectId: string; kind: "icon" | "splash"; url: string | null; label: string; help: string }) {
  const upload = useUploadStoreImage(projectId, kind)
  const inputRef = React.useRef<HTMLInputElement>(null)

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{label}</h3>
      <div className="flex items-center gap-3">
        <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-(--r-md) border border-border bg-muted">
          {/* A signed storage URL that expires: next/image would cache it past that. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {url ? <img src={url} alt="" className="size-full object-contain" /> : <ImageUp className="size-5 text-muted-foreground" />}
        </span>
        <div className="space-y-1">
          <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => inputRef.current?.click()}>
            {upload.isPending ? <Spinner /> : null} {url ? "Replace" : "Upload"}
          </Button>
          <p className="text-xs text-muted-foreground">{help}</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/png"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (file) upload.mutate(file)
          }}
        />
      </div>
      {upload.isError && <p className="text-xs text-destructive">{getApiErrorMessage(upload.error, "The upload didn't work.")}</p>}
      {upload.data?.warning && <p className="text-xs text-amber-600">{upload.data.warning}</p>}
    </section>
  )
}
