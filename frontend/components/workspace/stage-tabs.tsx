"use client"

import { cn } from "cn"

import { useVersionDiff, useVersions } from "./changes-view"

export type StageTab = "preview" | "canvas" | "code" | "changes"

const STAGE_TABS: { id: StageTab; label: string }[] = [
  { id: "preview", label: "Preview" },
  { id: "canvas", label: "Canvas" },
  { id: "code", label: "Code" },
  { id: "changes", label: "Changes" },
]

/** The bar above the stage that switches what it shows. Desktop only: small screens switch panes from a bottom bar. */
export function StageTabs({ projectId, tab, onTabChange }: { projectId: string; tab: StageTab; onTabChange: (tab: StageTab) => void }) {
  // The badge on Changes: how many files the current version changed.
  const currentVersion = useVersions(projectId).data?.current ?? null
  const changeCount = useVersionDiff(projectId, currentVersion).data?.files?.length ?? 0

  return (
    <div role="tablist" aria-label="Workspace view" className="flex h-10 shrink-0 items-stretch gap-6 border-b border-border bg-background px-4">
      {STAGE_TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onTabChange(t.id)}
          className={cn(
            "relative px-0.5 text-[14.5px] outline-none transition-colors focus-visible:text-foreground",
            tab === t.id
              ? "text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded after:bg-primary"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {t.label}
          {t.id === "changes" && changeCount > 0 && (
            <span className="ml-1.5 font-mono text-[11px] text-primary">{changeCount}</span>
          )}
        </button>
      ))}
    </div>
  )
}
