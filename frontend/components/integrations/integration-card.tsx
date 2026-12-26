import type { IntegrationStatus } from "@app/shared/api-types"
import { cn } from "@/lib/utils"
import type { CatalogEntry } from "./catalog"

/** Where an integration stands, as the card's status line and its dot. */
export function stateOf(entry: CatalogEntry, status: IntegrationStatus | undefined) {
  if (!entry.live) return { label: "Soon", on: false }
  if (status?.connected) return { label: "Connected", on: true }
  return { label: status && !status.configured ? "Unavailable" : "Available", on: false }
}

export function IntegrationIcon({ entry, size = "md" }: { entry: CatalogEntry; size?: "md" | "lg" }) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center border border-border bg-accent", size === "lg" ? "size-13 rounded-2xl" : "size-12 rounded-[14px]")}>
      <entry.Icon className={size === "lg" ? "size-6" : "size-5.5"} strokeWidth={1.7} aria-hidden />
    </span>
  )
}

/** One integration in the grid; selecting it shows it in the details panel. */
export function IntegrationCard({ entry, status, selected, onSelect }: { entry: CatalogEntry; status: IntegrationStatus | undefined; selected: boolean; onSelect: () => void }) {
  const state = stateOf(entry, status)
  const meta = state.on ? (status?.account ?? `${status?.projects.length ?? 0} in use`) : entry.category
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "flex flex-col gap-4 rounded-(--r-lg) border bg-card p-5.5 text-left transition-[border-color,box-shadow] duration-200 hover:border-foreground/22 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        selected ? "border-primary/70 shadow-[0_0_0_4px_color-mix(in_oklch,var(--action),transparent_88%)]" : "border-border",
      )}
    >
      <span className="flex items-start justify-between gap-3">
        <IntegrationIcon entry={entry} />
        <span className={cn("flex items-center gap-1.75 font-mono text-[11px] tracking-[0.08em] uppercase", state.on ? "text-primary" : "text-muted-foreground")}>
          <span className={cn("size-1.75 rounded-full", state.on ? "bg-primary" : "bg-muted-foreground")} aria-hidden />
          {state.label}
        </span>
      </span>
      <span>
        <span className="block text-[19px] font-medium tracking-[-0.015em]">{entry.name}</span>
        <span className="mt-1.5 block text-sm leading-relaxed text-muted-foreground">{entry.summary}</span>
      </span>
      <span className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3.5">
        <span className="truncate font-mono text-xs text-muted-foreground">{meta}</span>
        <span className={cn("shrink-0 rounded-(--r-sm) px-4 py-2 text-[13px] font-semibold", state.on || !entry.live ? "border border-border text-foreground" : "bg-(image:--lit-button) text-primary-foreground")}>
          {!entry.live ? "Details" : state.on ? "Manage" : "Connect"}
        </span>
      </span>
    </button>
  )
}
