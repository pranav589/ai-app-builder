export type AppTemplate = { name: string; tagline: string | null; publicSlug: string; updatedAt: string }

/** The official templates, refreshed hourly. Read without the visitor's cookies so the pages that list them stay static. */
export async function loadTemplates(): Promise<AppTemplate[]> {
  const base = (process.env.BACKEND_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "")
  try {
    const res = await fetch(`${base}/api/public/templates`, { next: { revalidate: 3600 } })
    if (!res.ok) return []
    return ((await res.json()) as { templates: AppTemplate[] }).templates
  } catch {
    // The API may be down or older than this build; the page still renders and the next refresh fills it in.
    return []
  }
}
