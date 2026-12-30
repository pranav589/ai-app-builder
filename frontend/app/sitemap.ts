import type { MetadataRoute } from "next"
import { SITE_URL } from "@/lib/site"
import { loadTemplates } from "@/lib/templates"

const PAGES = [
  "/",
  "/pricing",
  "/features/react-native",
  "/features/apk",
  "/features/export",
  "/guides/make-android-app-with-ai",
  "/guides/app-cost-in-india",
  "/guides/make-app-without-coding",
  "/india",
  "/templates",
  "/about",
  "/privacy",
  "/terms",
  "/refund",
]

export const revalidate = 3600

/** Public pages and our own templates. Apps people share by link are left out: they chose a link, not a search listing. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const templates = await loadTemplates()
  return [
    ...PAGES.map((path) => ({ url: `${SITE_URL}${path}` })),
    ...templates.map((t) => ({ url: `${SITE_URL}/p/${t.publicSlug}`, lastModified: t.updatedAt })),
  ]
}
