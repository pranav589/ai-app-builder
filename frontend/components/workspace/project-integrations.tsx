"use client"

import * as React from "react"
import Link from "next/link"
import { ArrowUpRight, BellRing, ChevronDown, Database, GitBranch, KeyRound, type LucideIcon, Smartphone, Sparkles } from "lucide-react"

import type { BackendInfo } from "@app/shared/agent/types"
import { providerInfo } from "@app/shared/app-backend/providers"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { useExpoStatus, useProjectGithubLink } from "@/hooks/use-project-links"
import { useAppAi } from "@/hooks/use-app-ai"
import { useServerKeys } from "@/hooks/use-server-keys"
import { useStoreSettings } from "@/hooks/use-store-settings"
import { getApiErrorMessage } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import { AppAiSetup } from "./app-ai-setup"
import { PushSetup } from "./push-setup"
import { ServerKeyList } from "./server-keys"

/** Which row to open with: the chat's and Publish's push prompts, and links from the account Integrations page, open push. */
export type IntegrationsFocus = "all" | "push"

type Tone = "ok" | "needed" | "off"

/** The app sends push notifications when a collection has a notify rule or a schedule rule that notifies (the same rule the server uses). */
export const sendsPush = (dataModel: DataModel | null) => Boolean(dataModel?.collections.some((c) => c.notify?.length || c.schedule?.some((rule) => rule.notify)))

function Row({
  Icon,
  name,
  status,
  tone,
  action,
  children,
}: {
  Icon: LucideIcon
  name: string
  status: string
  tone: Tone
  action?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <li className="border-t border-border py-4 first:border-t-0">
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-(--r-sm) bg-muted" aria-hidden>
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{name}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn("size-1.5 shrink-0 rounded-full", tone === "ok" ? "bg-primary" : tone === "needed" ? "bg-amber-500" : "bg-muted-foreground/40")} aria-hidden />
            <span className="truncate">{status}</span>
          </span>
        </span>
        {action}
      </div>
      {children}
    </li>
  )
}

function backendStatus(backend: BackendInfo | null): { status: string; tone: Tone } {
  if (!backend) return { status: "Not added: data stays on the phone", tone: "off" }
  if (backend.status === "provisioning") return { status: "Setting up…", tone: "needed" }
  if (backend.status === "error") return { status: "Needs attention", tone: "needed" }
  return { status: backend.projectName ?? "Connected", tone: "ok" }
}

function PushRow({ projectId, open, usesPush, expanded, onToggle }: { projectId: string; open: boolean; usesPush: boolean; expanded: boolean; onToggle: () => void }) {
  const settings = useStoreSettings(projectId, open && usesPush)
  const push = settings.data?.push
  if (!usesPush) return <Row Icon={BellRing} name="Push notifications" status="Not used: ask the AI for reminders or alerts" tone="off" />

  const ready = Boolean(push?.firebaseProject && !push.firebaseProblem)
  const status = settings.isPending ? "Checking…" : push?.firebaseProblem ? "The Firebase file doesn't match this app" : ready ? `Android: Firebase project ${push!.firebaseProject}` : "Android needs Firebase"
  return (
    <Row
      Icon={BellRing}
      name="Push notifications"
      status={status}
      tone={settings.isPending ? "off" : ready ? "ok" : "needed"}
      action={
        <Button size="sm" variant={ready ? "outline" : "default"} aria-expanded={expanded} onClick={onToggle}>
          {ready ? "Manage" : "Set up"} <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} />
        </Button>
      }
    >
      {expanded && (
        <div className="mt-4 rounded-(--r-md) border border-border bg-muted/40 p-4">
          {settings.isPending ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> Loading…
            </p>
          ) : settings.isError ? (
            <p className="text-sm text-destructive">{getApiErrorMessage(settings.error, "We couldn't load the push settings.")}</p>
          ) : push ? (
            <PushSetup projectId={projectId} push={push} />
          ) : null}
        </div>
      )}
    </Row>
  )
}

/** Keys the app's server side needs: its APIs' (declared by the AI in the manifest) and its payment provider's for payments. */
function KeysRow({ projectId, open, onOpenBackend }: { projectId: string; open: boolean; onOpenBackend: () => void }) {
  const keys = useServerKeys(projectId, open)
  const [expanded, setExpanded] = React.useState(false)
  const list = keys.data?.keys ?? []
  const missing = list.filter((k) => !k.set).length

  if (keys.isError) return <Row Icon={KeyRound} name="Keys" status={getApiErrorMessage(keys.error, "We couldn't check the keys.")} tone="needed" />
  if (!keys.data) return <Row Icon={KeyRound} name="Keys" status="Checking…" tone="off" />
  if (!list.length) return <Row Icon={KeyRound} name="Keys" status="None needed yet: an API that needs a key, or payments, add them" tone="off" />
  if (keys.data.backend === "none")
    return (
      <Row
        Icon={KeyRound}
        name="Keys"
        status="Needs a backend to keep them in"
        tone="needed"
        action={
          <Button size="sm" variant="outline" onClick={onOpenBackend}>
            Add backend
          </Button>
        }
      />
    )
  return (
    <Row
      Icon={KeyRound}
      name="Keys"
      status={missing ? `${missing} of ${list.length} still to set` : list.length === 1 ? "Set" : `All ${list.length} set`}
      tone={missing ? "needed" : "ok"}
      action={
        <Button size="sm" variant={missing ? "default" : "outline"} aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {missing ? "Set" : "Manage"} <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} />
        </Button>
      }
    >
      {expanded && (
        <div className="mt-4 rounded-(--r-md) border border-border bg-muted/40 p-4">
          <ServerKeyList projectId={projectId} keys={list} provider={keys.data.provider ?? "backend"} />
        </div>
      )}
    </Row>
  )
}

/** The AI behind the app's AI features (manifest `server.ai`): Tendril's, paid in credits, or the creator's own key. */
function AiRow({ projectId, open, onOpenBackend }: { projectId: string; open: boolean; onOpenBackend: () => void }) {
  const ai = useAppAi(projectId, open)
  const [expanded, setExpanded] = React.useState(false)
  const view = ai.data

  if (ai.isError) return <Row Icon={Sparkles} name="AI" status={getApiErrorMessage(ai.error, "We couldn't check the AI.")} tone="needed" />
  if (!view) return <Row Icon={Sparkles} name="AI" status="Checking…" tone="off" />
  if (!view.declared) return <Row Icon={Sparkles} name="AI" status="Not used: ask the AI for a feature like a chat assistant or photo reading" tone="off" />
  if (view.backend === "none")
    return (
      <Row
        Icon={Sparkles}
        name="AI"
        status="Needs a backend to run on"
        tone="needed"
        action={
          <Button size="sm" variant="outline" onClick={onOpenBackend}>
            Add backend
          </Button>
        }
      />
    )
  const status = view.source === "tendril" ? `Tendril AI: ${view.spentToday} of ${view.dailyCap} credits used today` : view.source === "own" ? "Your own AI key" : "Not set up: the preview shows sample answers"
  return (
    <Row
      Icon={Sparkles}
      name="AI"
      status={status}
      tone={view.source ? "ok" : "needed"}
      action={
        <Button size="sm" variant={view.source ? "outline" : "default"} aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {view.source ? "Manage" : "Set up"} <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} />
        </Button>
      }
    >
      {expanded && (
        <div className="mt-4 rounded-(--r-md) border border-border bg-muted/40 p-4">
          <AppAiSetup projectId={projectId} view={view} />
        </div>
      )}
    </Row>
  )
}

/** What this project connects to, and where each is set up. Opened from the header, and by the push prompts. */
export function ProjectIntegrations({
  projectId,
  focus,
  onFocusChange,
  backend,
  dataModel,
  onOpenBackend,
  onOpenGithub,
  onOpenExpo,
}: {
  projectId: string
  focus: IntegrationsFocus | null
  onFocusChange: (focus: IntegrationsFocus | null) => void
  backend: BackendInfo | null
  dataModel: DataModel | null
  onOpenBackend: () => void
  onOpenGithub: () => void
  onOpenExpo: () => void
}) {
  const open = focus !== null
  const github = useProjectGithubLink(projectId, open)
  const expo = useExpoStatus(open)
  const [pushExpanded, setPushExpanded] = React.useState(false)
  React.useEffect(() => {
    if (focus === "push") setPushExpanded(true)
  }, [focus])

  // The sheet closes first, so the dialog it hands over to isn't opened underneath it.
  const handOff = (go: () => void) => () => {
    onFocusChange(null)
    go()
  }
  const back = backendStatus(backend)
  const link = github.data?.link

  return (
    <Sheet open={open} onOpenChange={(o) => onFocusChange(o ? "all" : null)}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Integrations</SheetTitle>
          <SheetDescription>What this app connects to. Accounts are shared by all your apps.</SheetDescription>
        </SheetHeader>
        <ul className="px-4">
          <Row
            Icon={Database}
            name={backend ? `Backend (${providerInfo(backend.provider).label})` : "Backend"}
            status={back.status}
            tone={back.tone}
            action={
              <Button size="sm" variant="outline" onClick={handOff(onOpenBackend)}>
                {backend ? "Manage" : "Add"}
              </Button>
            }
          />
          <KeysRow projectId={projectId} open={open} onOpenBackend={handOff(onOpenBackend)} />
          <AiRow projectId={projectId} open={open} onOpenBackend={handOff(onOpenBackend)} />
          <PushRow projectId={projectId} open={open} usesPush={sendsPush(dataModel)} expanded={pushExpanded} onToggle={() => setPushExpanded((v) => !v)} />
          <Row
            Icon={GitBranch}
            name="GitHub"
            status={github.isPending ? "Checking…" : link ? `${link.repoOwner}/${link.repoName}` : "No repository yet"}
            tone={link ? "ok" : "off"}
            action={
              <Button size="sm" variant="outline" onClick={handOff(onOpenGithub)}>
                {link ? "Push" : "Link"}
              </Button>
            }
          />
          <Row
            Icon={Smartphone}
            name="Expo (app builds)"
            status={expo.isPending ? "Checking…" : expo.data?.connected ? (expo.data.username ?? "Connected") : "Not connected: needed to build the app"}
            tone={expo.data?.connected ? "ok" : "off"}
            action={
              !expo.isPending &&
              !expo.data?.connected && (
                <Button size="sm" variant="outline" onClick={handOff(onOpenExpo)}>
                  Connect
                </Button>
              )
            }
          />
        </ul>
        <Link href="/integrations" className="mx-4 mt-2 mb-6 flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
          All your account connections <ArrowUpRight className="size-3.5" />
        </Link>
      </SheetContent>
    </Sheet>
  )
}
