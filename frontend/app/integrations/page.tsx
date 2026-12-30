import type { Metadata } from "next"
import { SiteHeader } from "@/components/home/site-header"
import { SiteFooter } from "@/components/home/site-footer"
import { IntegrationsView } from "@/components/integrations/integrations-view"
import { NOINDEX } from "@/lib/seo"

export const metadata: Metadata = { title: "Integrations", robots: NOINDEX }

export default function IntegrationsPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <IntegrationsView />
      <SiteFooter />
    </div>
  )
}
