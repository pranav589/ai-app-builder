import type { Metadata } from "next"
import { SiteHeader } from "@/components/home/site-header"
import { SiteFooter } from "@/components/home/site-footer"
import { CreditsView } from "@/components/credits/credits-view"

export const metadata: Metadata = { title: "Credits — Tendril" }

export default function CreditsPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <CreditsView />
      <SiteFooter />
    </div>
  )
}
