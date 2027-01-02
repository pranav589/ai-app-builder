"use client"

import * as React from "react"
import {
  AlertCircle,
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  FileText,
  Layers,
  Loader2,
  Paperclip,
  RotateCw,
  Sparkles,
  Undo2,
  X,
  MousePointerClick,
} from "lucide-react"
import { cn } from "cn"

import type { ChangeSummary } from "@app/shared/agent/change-summary"
import type { AgentPhase, AppPlan, BuildProgress } from "@app/shared/agent/types"
import { elementLabel } from "@app/shared/agent/element-context"
import { FONT_PAIRINGS, fontFaceName, fontPairingName, previewFontCss, type FontPairingId } from "@app/shared/app-project/fonts"
import { describeJoining, rolesById } from "@app/shared/app-runtime/roles"
import type { ElementRef } from "@app/shared/preview/protocol"
import { estimateBuildCredits, PHOTO_CREDITS } from "@app/shared/credits"
import { MAX_PROMPT_LENGTH } from "@app/shared/project-rules"
import { BuyCreditsButton } from "@/components/credits/buy-credits-dialog"
import { Button } from "@/components/ui/button"
import type { AgentError } from "./use-agent"
import type { ChatMessage, ScreenNode } from "./types"

// ---------------------------------------------------------------- light Markdown

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
          <strong key={i} className="font-semibold">
            {p.slice(2, -2)}
          </strong>
        ) : p.startsWith("`") && p.endsWith("`") && p.length > 2 ? (
          <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
            {p.slice(1, -1)}
          </code>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        )
      )}
    </>
  )
}

/** Paragraphs, "- " and "1. " lists, **bold** and `code`. Never renders raw HTML. */
function RichText({ text, caret }: { text: string; caret?: boolean }) {
  const blocks = text.trim().split(/\n{2,}/)
  return (
    <div className="space-y-2.5 text-sm leading-relaxed">
      {blocks.map((block, bi) => {
        const lines = block.split("\n")
        const last = bi === blocks.length - 1
        const isList = lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l))
        if (isList) {
          const ordered = /^\s*\d/.test(lines[0])
          const List = ordered ? "ol" : "ul"
          return (
            <List key={bi} className={cn("space-y-1 pl-5", ordered ? "list-decimal" : "list-disc")}>
              {lines.map((l, li) => (
                <li key={li} className="pl-0.5 break-words marker:text-muted-foreground">
                  <Inline text={l.replace(/^\s*([-*•]|\d+[.)])\s+/, "")} />
                  {caret && last && li === lines.length - 1 && <Caret />}
                </li>
              ))}
            </List>
          )
        }
        return (
          <p key={bi} className="break-words whitespace-pre-wrap">
            <Inline text={block.replace(/^#+\s*/gm, "")} />
            {caret && last && <Caret />}
          </p>
        )
      })}
      {caret && !text.trim() && <Caret />}
    </div>
  )
}

const Caret = () => <span aria-hidden className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[2px] animate-pulse bg-primary" />

// ---------------------------------------------------------------- cards

/** The plan's font, drawn in its own faces (the preview's /preview/fonts files) so the creator sees it before building. */
function PlanFont({ id }: { id: FontPairingId }) {
  const { heading, body, feel } = FONT_PAIRINGS[id]
  return (
    <div className="mt-2.5 flex items-center gap-3 rounded-(--r-sm) bg-muted/50 p-2.5">
      {/* React hoists and dedupes this by href, so every plan card shares one copy. */}
      <style href="plan-fonts" precedence="default">
        {previewFontCss("/preview/fonts")}
      </style>
      <span className="shrink-0 text-2xl leading-none" style={{ fontFamily: fontFaceName(heading, "700") }}>
        Aa
      </span>
      <span className="min-w-0">
        <span className="block text-sm" style={{ fontFamily: fontFaceName(heading, "600") }}>
          {fontPairingName(id)}
        </span>
        <span className="block text-xs text-muted-foreground" style={{ fontFamily: fontFaceName(body, "400") }}>
          {feel}
        </span>
      </span>
    </div>
  )
}

function PlanCard({
  plan,
  current,
  phase,
  busy,
  onApprove,
  onRequestChanges,
}: {
  plan: AppPlan
  current: boolean
  phase: AgentPhase
  busy: boolean
  onApprove: () => void
  onRequestChanges: () => void
}) {
  const [open, setOpen] = React.useState(current)
  React.useEffect(() => setOpen(current), [current])
  const awaiting = current && phase === "awaiting_approval"
  const approved = current && (phase === "generating" || phase === "ready")
  const d = plan.design
  const estimate = estimateBuildCredits(plan.screens.length)

  return (
    <div className={cn("mt-3 overflow-hidden rounded-(--r-md) border bg-background", awaiting ? "border-primary/40 shadow-[0_0_0_3px_color-mix(in_oklch,var(--action),transparent_92%)]" : "border-border")}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-muted/50"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-(--r-sm) text-white" style={{ background: d.primaryColor }}>
          <Layers className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{plan.appName}</span>
          <span className="block text-xs text-muted-foreground">
            {plan.screens.length} {plan.screens.length === 1 ? "screen" : "screens"} · {current ? (approved ? "Approved" : "Proposed plan") : "Earlier version"}
          </span>
        </span>
        {approved && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
            <Check className="size-3" /> Approved
          </span>
        )}
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="space-y-4 border-t border-border px-3.5 py-3.5">
          {plan.summary && <p className="text-sm leading-relaxed text-muted-foreground">{plan.summary}</p>}

          <section>
            <h4 className="mb-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Screens</h4>
            <ol className="space-y-2">
              {plan.screens.map((s, i) => (
                <li key={s.id} className="flex gap-2.5 rounded-(--r-sm) bg-muted/50 p-2.5">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-background text-[11px] font-medium tabular-nums shadow-sm">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{s.name}</p>
                    {s.purpose && <p className="text-xs leading-relaxed text-muted-foreground">{s.purpose}</p>}
                    {s.keyElements.length > 0 && (
                      <ul className="mt-1.5 flex flex-wrap gap-1">
                        {s.keyElements.slice(0, 6).map((k) => (
                          <li key={k} className="rounded-md border border-border bg-background px-1.5 py-0.5 text-[11px] text-foreground/75">
                            {k}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {!!plan.roles?.length && (
            <section>
              <h4 className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Roles</h4>
              <ul className="space-y-1.5 text-sm">
                {plan.roles.map((r) => (
                  <li key={r.id}>
                    <span className="font-medium">{r.label}</span>: {r.does}
                    <span className="block text-xs text-muted-foreground first-letter:uppercase">{describeJoining(r, rolesById(plan.roles) ?? {})}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {plan.coreFeatures.length > 0 && (
            <section>
              <h4 className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Core features</h4>
              <ul className="list-disc space-y-0.5 pl-4 text-sm marker:text-muted-foreground">
                {plan.coreFeatures.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h4 className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Look and feel</h4>
            <div className="mb-2 flex gap-1.5">
              {[d.primaryColor, d.accentColor, d.backgroundColor, d.surfaceColor, d.textColor].map((c, i) => (
                <span key={i} title={c} className="size-6 rounded-md ring-1 ring-foreground/10" style={{ background: c }} />
              ))}
            </div>
            <p className="text-sm text-muted-foreground">{d.style}</p>
            {d.fontPairing && <PlanFont id={d.fontPairing} />}
          </section>

          {!!plan.apis?.length && (
            <section>
              <h4 className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Live data</h4>
              <ul className="space-y-0.5 text-sm text-muted-foreground">
                {plan.apis.map((url) => (
                  <li key={url} title={url} className="truncate">
                    {new URL(url).hostname}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {plan.navigation && (
            <section>
              <h4 className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Navigation</h4>
              <p className="text-sm text-muted-foreground">{plan.navigation}</p>
            </section>
          )}
        </div>
      )}

      {awaiting && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/40 px-3.5 py-2.5">
          <Button size="sm" className="h-8 rounded-(--r-sm) px-3" disabled={busy} onClick={onApprove}>
            <Sparkles /> Approve & build
          </Button>
          <Button size="sm" variant="ghost" className="h-8 rounded-(--r-sm) px-3" disabled={busy} onClick={onRequestChanges}>
            Request changes
          </Button>
          <span className="ml-auto text-xs text-muted-foreground">
            Building costs about {estimate.low}–{estimate.high} credits, plus {PHOTO_CREDITS} {PHOTO_CREDITS === 1 ? "credit" : "credits"} for each AI-made photo it needs. Failed attempts are free.
          </span>
        </div>
      )}
    </div>
  )
}

function BuildCard({ build }: { build: BuildProgress }) {
  const total = build.screens.length
  const done = build.screens.filter((s) => s.state === "ready").length
  const running = build.screens.some((s) => s.state === "generating" || s.state === "pending")
  return (
    <div className="mt-3 rounded-(--r-md) border border-border bg-background p-3">
      <div className="mb-2.5 flex items-center justify-between text-xs">
        <span className="font-medium">{running ? "Designing screens" : "Screens"}</span>
        <span className="text-muted-foreground tabular-nums">
          {done}/{total}
        </span>
      </div>
      <div className="mb-3 h-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <ol className="space-y-1.5">
        {build.screens.map((s) => (
          <li key={s.id} className="flex items-center gap-2.5 font-mono text-[12.5px]">
            <span
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded-full",
                s.state === "ready" && "bg-primary text-primary-foreground",
                s.state === "pending" && "border border-border",
                s.state === "error" && "bg-destructive/15 text-destructive"
              )}
            >
              {s.state === "ready" && <Check className="size-2.5" strokeWidth={3} />}
              {s.state === "generating" && <Loader2 className="size-4 animate-spin text-primary" />}
              {s.state === "error" && <X className="size-2.5" strokeWidth={3} />}
            </span>
            <span className={cn(s.state === "pending" && "text-muted-foreground", s.state === "generating" && "font-medium")}>{s.name}</span>
            {s.state === "generating" && <span className="shimmer-text text-xs">designing…</span>}
            {s.state === "error" && <span className="text-xs text-destructive">failed</span>}
          </li>
        ))}
      </ol>
    </div>
  )
}

// ---------------------------------------------------------------- messages

const AgentAvatar = ({ active }: { active?: boolean }) => (
  <span className={cn("relative flex size-7 shrink-0 items-center justify-center rounded-(--r-sm) bg-muted", active && "bg-primary/10 text-primary")}>
    <Sparkles className={cn("size-3.5", active && "animate-pulse")} />
  </span>
)

function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="max-w-[88%] rounded-(--r-md) bg-accent px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
        {message.element && (
          <p className="mb-1.5 inline-flex max-w-full items-center gap-1 rounded-full bg-foreground/10 px-2 py-0.5 text-xs">
            <MousePointerClick className="size-3 shrink-0" />
            <span className="truncate">{elementLabel(message.element)}</span>
          </p>
        )}
        <p className="break-words whitespace-pre-wrap">{message.text}</p>
      </div>
      {message.assets && message.assets.length > 0 && (
        <div className="flex max-w-[88%] flex-wrap justify-end gap-1.5">
          {message.assets.map((a) => (
            <a
              key={a.id}
              href={a.url ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="flex max-w-44 items-center gap-2 rounded-(--r-sm) border border-border bg-background p-1 pr-2.5 text-xs transition-colors hover:bg-muted"
            >
              {a.url && a.type.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.url} alt="" className="size-7 shrink-0 rounded-md object-cover" />
              ) : (
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
                  <FileText className="size-3.5 text-muted-foreground" />
                </span>
              )}
              <span className="truncate">{a.name}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

function AgentBlock({ children, active }: { children: React.ReactNode; active?: boolean }) {
  return (
    <div className="flex items-start gap-2.5">
      <AgentAvatar active={active} />
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="mb-1 font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase">Agent</p>
        {children}
      </div>
    </div>
  )
}

/**
 * The server sends a new status line only when the label itself changes (not
 * once a second), each carrying `since`; the elapsed-seconds counter here is
 * purely a client-side tick, so the SSE stream stays quiet while this still visibly counts.
 */
function ActivityLine({ text, since }: { text: string; since: number | null }) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!since) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [since])
  const secs = since ? Math.max(0, Math.round((now - since) / 1000)) : null

  return (
    <p role="status" className="flex items-center gap-2 font-mono text-[12.5px]">
      <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
      <span className="shimmer-text truncate">
        {text}
        {secs !== null && secs > 0 ? ` · ${secs}s` : ""}
      </span>
    </p>
  )
}

/** What an edit changed, with a warning for other screens it touched and a way to take it back (the latest edit only: restoring an older one would undo the ones after it). */
function ChangeCard({ change, latest, busy, onUndo }: { change: ChangeSummary; latest: boolean; busy: boolean; onUndo: () => void }) {
  return (
    <div className="mt-2 space-y-1 rounded-(--r-md) border border-border bg-muted/40 p-2.5 text-xs">
      <p>
        <span className="font-medium">Changed:</span> {change.changed.join(", ") || "nothing"}
      </p>
      {change.untouched.length > 0 && (
        <p className="text-muted-foreground">
          <span className="font-medium">Not touched:</span> {change.untouched.join(", ")}
        </p>
      )}
      {change.outOfScope.length > 0 && (
        <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          <span>Also changed {change.outOfScope.join(", ")}, which you didn&apos;t ask about. Check it, or undo.</span>
        </p>
      )}
      {change.undone ? (
        <p className="pt-0.5 text-muted-foreground">This change was undone.</p>
      ) : (
        latest &&
        change.undoTo !== null && (
          <Button variant="outline" size="sm" className="mt-1" disabled={busy} onClick={onUndo}>
            <Undo2 /> Undo this change
          </Button>
        )
      )}
    </div>
  )
}

// ---------------------------------------------------------------- panel

export function ChatPanel({
  messages,
  streaming,
  status,
  statusSince,
  planProgress,
  phase,
  busy,
  error,
  credits,
  onSend,
  onApprove,
  onRetry,
  onDismissError,
  editTarget,
  onClearEditTarget,
  attachedElement,
  onClearAttachedElement,
  inputRef,
  unsent,
  onUndo,
  undoing,
  notice,
}: {
  messages: ChatMessage[]
  streaming: { id: string; text: string } | null
  status: string | null
  statusSince: number | null
  planProgress: string[]
  phase: AgentPhase
  busy: boolean
  error: AgentError | null
  credits: { used: number; freeRepairs: number; failedWork?: boolean; photosPending?: number } | null
  onSend: (text: string) => void
  onApprove: () => void
  onRetry: () => void
  onDismissError: () => void
  editTarget: ScreenNode | null
  onClearEditTarget: () => void
  /** The canvas element selected in Edit Mode: sent along with the next message. */
  attachedElement: ElementRef | null
  onClearAttachedElement: () => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  /** A message that couldn't be sent, to put back in the box. */
  unsent: { text: string } | null
  /** Takes the edit in this message back. */
  onUndo: (messageId: string) => void
  undoing: boolean
  /** A note from the workspace below the conversation, such as the push setup prompt. */
  notice?: React.ReactNode
}) {
  const [value, setValue] = React.useState("")
  React.useEffect(() => {
    if (unsent) setValue((v) => v || unsent.text)
  }, [unsent])
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const pinned = React.useRef(true)

  const currentPlanId = React.useMemo(() => [...messages].reverse().find((m) => m.kind === "plan" && m.plan)?.id, [messages])

  // Follow new output unless the user has scrolled up to read.
  React.useEffect(() => {
    const el = scrollRef.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [messages, streaming?.text, status, planProgress.length, error])

  React.useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [value, inputRef])

  const canSend = !!value.trim() && !busy
  const submit = () => {
    if (!canSend) return
    onSend(value.trim())
    setValue("")
    pinned.current = true
  }

  const requestChanges = () => {
    inputRef.current?.focus()
    if (!value) setValue("")
  }

  // While prose streams in, the text itself is the progress; otherwise show what the agent is doing.
  const lastChangeId = messages.findLast((m) => m.change)?.id
  const showActivity = busy && !!status && status !== "Writing"

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-5"
        role="log"
        aria-live="polite"
        aria-busy={busy}
      >
        <div className="space-y-5">
          {messages.map((m) =>
            m.sender === "user" ? (
              <UserMessage key={m.id} message={m} />
            ) : (
              <AgentBlock key={m.id}>
                {m.text && <RichText text={m.text} />}
                {m.kind === "plan" && m.plan && (
                  <PlanCard
                    plan={m.plan}
                    current={m.id === currentPlanId}
                    phase={phase}
                    busy={busy}
                    onApprove={onApprove}
                    onRequestChanges={requestChanges}
                  />
                )}
                {m.kind === "build" && m.build && <BuildCard build={m.build} />}
                {m.change && <ChangeCard change={m.change} latest={m.id === lastChangeId} busy={busy || undoing} onUndo={() => onUndo(m.id)} />}
                {m.version !== undefined && (
                  <span className="mt-2 inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    Version {m.version}
                  </span>
                )}
              </AgentBlock>
            )
          )}

          {(streaming || showActivity) && (
            <AgentBlock active>
              {streaming && streaming.text && <RichText text={streaming.text} caret={!planProgress.length} />}
              {planProgress.length > 0 && (
                <div className="mt-3 rounded-(--r-md) border border-dashed border-primary/40 bg-primary/[0.03] p-3">
                  <p className="mb-2 text-xs font-medium text-primary">Drafting the plan</p>
                  <ol className="flex flex-wrap gap-1.5">
                    {planProgress.map((n, i) => (
                      <li key={`${n}-${i}`} className="animate-in fade-in-0 slide-in-from-bottom-1 rounded-md bg-background px-2 py-1 text-xs shadow-sm ring-1 ring-border">
                        {i + 1}. {n}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {showActivity && <div className={cn(streaming?.text && "mt-2.5")}><ActivityLine text={status!} since={statusSince} /></div>}
            </AgentBlock>
          )}

          {credits !== null && !busy && (
            <p className="text-xs text-muted-foreground">
              {[
                credits.used ? `Used ${credits.used} ${credits.used === 1 ? "credit" : "credits"}` : "No credits were used",
                credits.used > 0 && credits.failedWork && "what failed to build was free",
                credits.freeRepairs > 0 && `${credits.freeRepairs} ${credits.freeRepairs === 1 ? "repair attempt was" : "repair attempts were"} free`,
                !!credits.photosPending &&
                  `${credits.photosPending} AI ${credits.photosPending === 1 ? "photo is" : "photos are"} still being made, ${credits.photosPending * PHOTO_CREDITS} more ${credits.photosPending * PHOTO_CREDITS === 1 ? "credit" : "credits"} once ready`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}

          {error && (
            <div role="alert" className="flex items-start gap-2.5 rounded-(--r-md) border border-destructive/25 bg-destructive/5 p-3 text-sm">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1">
                <p>{error.message}</p>
                {error.free && <p className="mt-1 text-xs text-muted-foreground">No credits were used.</p>}
                {error.outOfCredits && (
                  <div className="mt-2">
                    <BuyCreditsButton onPurchased={onRetry} />
                  </div>
                )}
                {error.retry && !error.outOfCredits && (
                  <Button size="sm" variant="outline" className="mt-2 h-7" onClick={onRetry}>
                    <RotateCw /> Try again
                  </Button>
                )}
              </div>
              <button type="button" onClick={onDismissError} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground">
                <X className="size-4" />
              </button>
            </div>
          )}

          {!busy && notice}
        </div>
      </div>

      <div className="shrink-0 p-3 pt-0">
        <div className="rounded-(--r-lg) border border-border bg-card p-2 shadow-[0_12px_24px_-12px_rgba(0,0,0,0.5)] transition-all focus-within:border-primary/40 focus-within:shadow-[0_0_0_3px_color-mix(in_oklch,var(--action),transparent_88%)]">
          {attachedElement && (
            <div className="mb-1 flex px-1 pt-0.5">
              <span
                className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-primary/10 py-0.5 pr-1 pl-2.5 text-xs font-medium text-primary animate-in fade-in-0 zoom-in-95 duration-150"
                title={`${attachedElement.eid}`}
              >
                <MousePointerClick className="size-3 shrink-0" />
                <span className="truncate">
                  {elementLabel(attachedElement)}
                  {attachedElement.screenName ? <span className="font-normal opacity-70"> · {attachedElement.screenName}</span> : null}
                </span>
                <button
                  type="button"
                  onClick={onClearAttachedElement}
                  aria-label="Detach the selected element"
                  className="flex size-4 shrink-0 items-center justify-center rounded-full hover:bg-primary/15"
                >
                  <X className="size-3" />
                </button>
              </span>
            </div>
          )}
          {editTarget && !attachedElement && (
            <div className="mb-1 flex px-1 pt-0.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 py-0.5 pr-1 pl-2.5 text-xs font-medium text-primary">
                Editing: {editTarget.name}
                <button
                  type="button"
                  onClick={onClearEditTarget}
                  aria-label="Stop editing this screen"
                  className="flex size-4 items-center justify-center rounded-full hover:bg-primary/15"
                >
                  <X className="size-3" />
                </button>
              </span>
            </div>
          )}
          <textarea
            ref={inputRef}
            value={value}
            rows={2}
            maxLength={MAX_PROMPT_LENGTH}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            placeholder={
              attachedElement
                ? `Describe the change to this ${attachedElement.tag}…`
                : editTarget
                ? `Describe changes to ${editTarget.name}…`
                : phase === "awaiting_approval"
                  ? "Ask for changes to the plan, or approve it…"
                  : busy
                    ? "The agent is working. You can type your next message…"
                    : "Ask for changes or new features…"
            }
            className="block max-h-[180px] min-h-12 w-full resize-none bg-transparent px-2 py-1.5 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
          />
          <div className="flex items-center justify-between pt-1">
            <Button variant="ghost" size="icon-sm" aria-label="Attach files (coming soon)" title="Attach files (coming soon)" className="text-muted-foreground" disabled>
              <Paperclip />
            </Button>
            <div className="flex items-center gap-2">
              <span className={cn("inline-flex items-center gap-1.5 font-mono text-[11px]", busy ? "text-primary" : "text-muted-foreground")}>
          <span className={cn("size-1.5 rounded-full", busy ? "animate-pulse bg-primary" : phase === "awaiting_approval" ? "bg-amber-500" : "bg-primary")} />
          {busy ? "Working" : phase === "awaiting_approval" ? "Waiting for you" : "Ready"}
        </span>
              <Button size="icon-sm" disabled={!canSend} onClick={submit} aria-label="Send message" className="rounded-(--r-sm)">
                {busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
