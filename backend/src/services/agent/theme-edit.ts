import { eq } from "drizzle-orm"

import { db, projects } from "@/db"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { activeThemeOf, applyThemeChange, type ThemeChange } from "@app/shared/app-runtime/theme"
import type { AppPlan } from "@app/shared/agent/types"
import { platformFiles } from "@/lib/app-project/templates"
import { commitSnapshot } from "@/lib/versions/store"
import { saveMessage, setPhase } from "./history"
import type { LiveRun } from "./registry"
import { traceSpan } from "../tracing/context"

/** The generated files that carry theme values; every screen reads colors through useTheme(), so nothing else changes. */
const THEME_FILES = ["theme/themes.json", "app.json"]

/**
 * A look-only change (colors, corner style) applied straight to the theme
 * package: no planner, no approval, no screen rebuilt. The package keeps its
 * hash, so the next build doesn't treat it as a design change either.
 * Returns false when there's nothing usable to apply (the caller falls back to the planner).
 */
export async function runThemeEdit(run: LiveRun, projectId: string, userId: string | null, doc: AppDoc, plan: AppPlan, change: ThemeChange): Promise<boolean> {
  return traceSpan("step", "theme edit", async () => {
    if (!doc.themes || !doc.data || (!change.radius && !Object.keys(change.colors ?? {}).length)) return false
    const themes = applyThemeChange(doc.themes, change)
    const regenerated = platformFiles(plan, themes, doc.data)
    const files = { ...doc.files, ...Object.fromEntries(THEME_FILES.filter((p) => regenerated[p]).map((p) => [p, regenerated[p]])) }

    // The preview restyles from these immediately; the commit below only persists it.
    run.emit({ type: "foundation", themes, data: doc.data })
    run.emit({ type: "files", files })

    const active = activeThemeOf(themes)
    const { version } = await commitSnapshot(projectId, { ...doc, themes, files }, {
      author: userId,
      intent: `Theme: ${[change.colors && Object.keys(change.colors).join(", "), change.radius && `${change.radius} corners`].filter(Boolean).join("; ")}`,
      runId: run.runId,
    })

    const what = [change.colors && Object.keys(change.colors).length ? "colors" : "", change.radius ? `${change.radius} corners` : ""].filter(Boolean).join(" and ")
    const [msg] = await Promise.all([
      saveMessage(projectId, { sender: "assistant", kind: "standard", text: `Updated the ${active?.name ?? "app"} theme's ${what}. Every screen picks it up; nothing was rebuilt.`, version }),
      setPhase(projectId, "ready"),
      // The project card's swatch.
      active && db.update(projects).set({ themeColor: active.colors.primary }).where(eq(projects.id, projectId)),
    ])
    run.emit({ type: "message_done", message: msg })
    run.emit({ type: "phase", phase: "ready" })
    return true
  }, { change })
}
