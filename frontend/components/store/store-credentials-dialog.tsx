"use client"

import * as React from "react"
import { Apple, Smartphone, Trash2 } from "lucide-react"

import type { StoreCredentialKind } from "@app/shared/api-types"
import { StoreCredentialForm } from "@/components/store/store-credential-form"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useDeleteStoreCredential, useStoreCredentials } from "@/hooks/use-store-credentials"
import { getApiErrorMessage } from "@/lib/api-client"

export const CREDENTIAL_KINDS: Record<StoreCredentialKind, { label: string; Icon: typeof Apple }> = {
  apple_asc_key: { label: "App Store Connect", Icon: Apple },
  google_play_sa: { label: "Google Play", Icon: Smartphone },
}

/** The account's store keys: list, delete, and add. Opened from the account menu. */
export function StoreCredentialsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const credentials = useStoreCredentials(open)
  const remove = useDeleteStoreCredential()
  const [kind, setKind] = React.useState<StoreCredentialKind>("google_play_sa")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-4 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Store keys</DialogTitle>
          <DialogDescription>Keys Tendril uses to send your builds to the App Store and Google Play. They work for all your apps.</DialogDescription>
        </DialogHeader>

        {credentials.isPending ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Loading…
          </p>
        ) : credentials.isError ? (
          <p className="text-sm text-destructive">{getApiErrorMessage(credentials.error, "We couldn't load your keys.")}</p>
        ) : credentials.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No keys yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-(--r-md) border">
            {credentials.data.map((c) => {
              const { Icon, label } = CREDENTIAL_KINDS[c.kind]
              return (
                <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {label} · {c.publicId}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete ${c.label}`}
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete "${c.label}"? Submissions using it will need another key.`)) remove.mutate(c.id)
                    }}
                  >
                    {remove.isPending && remove.variables === c.id ? <Spinner className="size-3.5" /> : <Trash2 className="size-3.5" />}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        {remove.isError && <p className="text-sm text-destructive">{getApiErrorMessage(remove.error, "We couldn't delete the key.")}</p>}

        <div className="space-y-3 border-t pt-4">
          <p className="text-sm font-medium">Add a key</p>
          <Tabs value={kind} onValueChange={(v) => setKind(v as StoreCredentialKind)}>
            <TabsList>
              {(Object.keys(CREDENTIAL_KINDS) as StoreCredentialKind[]).map((k) => (
                <TabsTrigger key={k} value={k}>
                  {CREDENTIAL_KINDS[k].label}
                </TabsTrigger>
              ))}
            </TabsList>
            {(Object.keys(CREDENTIAL_KINDS) as StoreCredentialKind[]).map((k) => (
              <TabsContent key={k} value={k} className="pt-3">
                <StoreCredentialForm kind={k} />
              </TabsContent>
            ))}
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  )
}
