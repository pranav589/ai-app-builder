"use client"

import * as React from "react"
import Link from "next/link"
import { ArrowUpRight, Check } from "lucide-react"

import type { IntegrationProject, IntegrationStatus } from "@app/shared/api-types"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { ExpoConnectDialog } from "@/components/workspace/expo-connect-dialog"
import { useDisconnectIntegration } from "@/hooks/use-integrations"
import { getApiErrorMessage } from "@/lib/api-client"
import { CONNECT_URL, type CatalogEntry, type LiveEntry } from "./catalog"
import { IntegrationIcon } from "./integration-card"

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h3 className="mt-7 font-mono text-[13px] tracking-[0.1em] text-muted-foreground uppercase">{children}</h3>
)

function Ticks({ items }: { items: string[] }) {
  return (
    <ul className="mt-3 flex flex-col gap-2.5">
      {items.map((item) => (
        <li key={item} className="flex gap-2.5 text-sm leading-normal text-foreground/85">
          <Check className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={2.4} aria-hidden />
          {item}
        </li>
      ))}
    </ul>
  )
}

/** Projects that use something; each opens in its workspace (`query` opens a panel there), where it is changed. */
function ProjectList({ heading, projects, empty, query = "" }: { heading: string; projects: IntegrationProject[]; empty: string; query?: string }) {
  return (
    <>
      <Heading>{heading}</Heading>
      {projects.length === 0 ? (
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-2.5 flex flex-col">
          {projects.map((p) => (
            <li key={p.id} className="border-t border-border first:border-t-0">
              <Link href={`/workspace/${encodeURIComponent(p.id)}${query}`} className="group flex items-center gap-3 py-3">
                <span className="flex size-8.5 shrink-0 items-center justify-center rounded-(--r-sm) bg-(--stone) text-[13px] font-semibold text-(--stone-ink)" aria-hidden>
                  {p.name.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{p.name}</span>
                  <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">{p.detail}</span>
                </span>
                <ArrowUpRight className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" aria-label={`Open ${p.name}`} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function Disconnect({ entry }: { entry: LiveEntry }) {
  const [open, setOpen] = React.useState(false)
  const disconnect = useDisconnectIntegration()
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <Button variant="outline" className="h-11 text-destructive" onClick={() => setOpen(true)}>
        Disconnect
      </Button>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect {entry.name}?</AlertDialogTitle>
          <AlertDialogDescription>{entry.disconnect}</AlertDialogDescription>
        </AlertDialogHeader>
        {disconnect.isError && <p className="text-sm text-destructive">{getApiErrorMessage(disconnect.error)}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={disconnect.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={disconnect.isPending}
            onClick={(e) => {
              e.preventDefault()
              disconnect.mutate(entry.live, { onSuccess: () => setOpen(false) })
            }}
          >
            Disconnect
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function ConnectButton({ entry, status, onConnected }: { entry: LiveEntry; status: IntegrationStatus | undefined; onConnected: () => void }) {
  const [expoOpen, setExpoOpen] = React.useState(false)
  const [leaving, setLeaving] = React.useState(false)
  if (status && !status.configured) {
    return <p className="mt-6 rounded-(--r-md) bg-muted px-4 py-3.5 text-sm text-muted-foreground">{entry.name} isn&apos;t set up on this server yet.</p>
  }
  const url = CONNECT_URL[entry.live]
  return (
    <>
      <Button
        className="mt-6 h-12 w-full bg-(image:--lit-button) text-[15px] font-semibold"
        disabled={!status || leaving}
        onClick={() => {
          if (!url) return setExpoOpen(true)
          setLeaving(true)
          window.location.assign(url)
        }}
      >
        {leaving ? "Opening…" : `Connect ${entry.name}`}
      </Button>
      {!url && <ExpoConnectDialog open={expoOpen} onOpenChange={setExpoOpen} onSuccess={onConnected} />}
    </>
  )
}

/** The selected integration: its account and projects once connected, else what it does and how to connect it. */
export function IntegrationDetails({
  entry,
  status,
  pushApps,
  onConnected,
}: {
  entry: CatalogEntry
  status: IntegrationStatus | undefined
  pushApps: IntegrationProject[] | undefined
  onConnected: () => void
}) {
  return (
    <aside aria-label={`${entry.name} details`} className="rounded-(--r-lg) border border-border bg-card p-7 lg:sticky lg:top-24">
      <div className="flex items-center gap-3.5">
        <IntegrationIcon entry={entry} size="lg" />
        <div>
          <h2 className="text-[22px] font-medium tracking-[-0.02em]">{entry.name}</h2>
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">{entry.category}</p>
        </div>
      </div>

      {entry.live && status?.connected ? (
        <>
          <div className="mt-5.5 flex items-center justify-between gap-3 rounded-(--r-md) border border-primary/35 bg-muted px-4 py-3.5">
            <div className="min-w-0">
              <p className="font-mono text-xs tracking-[0.08em] text-primary uppercase">Connected account</p>
              <p className="mt-1 truncate text-[15px] font-medium">{status.account ?? `Your ${entry.name} account`}</p>
            </div>
            <span className="ping-soft size-2.5 shrink-0 rounded-full bg-primary" aria-hidden />
          </div>
          <ProjectList heading="Used in projects" projects={status.projects} empty={`No project uses it yet. ${entry.perProject}`} />
          <Heading>What Tendril can do</Heading>
          <Ticks items={entry.can} />
          <div className="mt-7 flex">
            <Disconnect entry={entry} />
          </div>
        </>
      ) : (
        <>
          <p className="mt-5.5 text-[15px] leading-relaxed text-muted-foreground">{entry.about}</p>
          {entry.live ? (
            <>
              <Heading>What it unlocks</Heading>
              <Ticks items={entry.unlocks} />
              <p className="mt-5.5 rounded-(--r-md) bg-muted px-4 py-3.5 text-[13px] leading-relaxed text-muted-foreground">
                Your {entry.live === "expo" ? "token stays" : "access stays"} encrypted on Tendril&apos;s server and never goes into the apps you build.
              </p>
              <ConnectButton entry={entry} status={status} onConnected={onConnected} />
            </>
          ) : (
            <>
              {/* Push is set up per app today, so the apps that need it are listed here until Firebase connects once. */}
              {entry.id === "firebase" && pushApps && (
                <ProjectList heading="Apps that send notifications" projects={pushApps} empty="None of your apps sends push notifications yet." query="?integrations=push" />
              )}
              <Button variant="outline" disabled className="mt-6 h-12 w-full text-[15px]">
                {entry.id === "firebase" ? "Connect once: coming soon" : "Coming soon"}
              </Button>
            </>
          )}
        </>
      )}
    </aside>
  )
}
