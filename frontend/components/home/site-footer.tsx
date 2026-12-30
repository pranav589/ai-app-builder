import Link from "next/link"

import { SUPPORT_EMAIL } from "@/lib/site"

const LINKS = [
  { label: "Pricing", href: "/pricing" },
  { label: "Templates", href: "/templates" },
  { label: "React Native", href: "/features/react-native" },
  { label: "Android APK", href: "/features/apk" },
  { label: "Android app guide", href: "/guides/make-android-app-with-ai" },
  { label: "App cost guide", href: "/guides/app-cost-in-india" },
  { label: "No-code guide", href: "/guides/make-app-without-coding" },
  { label: "Code export", href: "/features/export" },
  { label: "India", href: "/india" },
  { label: "About", href: "/about" },
  { label: "Privacy", href: "/privacy" },
  { label: "Terms", href: "/terms" },
  { label: "Refunds", href: "/refund" },
]

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-6 py-8 sm:flex-row lg:px-10">
        <p className="shrink-0 font-mono text-xs text-muted-foreground">© {new Date().getFullYear()} Tendril</p>
        <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="ulink hover:text-foreground">{l.label}</Link>
          ))}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="ulink hover:text-foreground">Support</a>
        </div>
      </div>
    </footer>
  )
}
