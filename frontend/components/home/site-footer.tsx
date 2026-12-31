import Link from "next/link"

import { Logo } from "@/components/logo"
import { SUPPORT_EMAIL } from "@/lib/site"

const GROUPS = [
  {
    title: "Product",
    links: [
      { label: "Pricing", href: "/pricing" },
      { label: "Templates", href: "/templates" },
      { label: "React Native", href: "/features/react-native" },
      { label: "Android APK", href: "/features/apk" },
      { label: "Code export", href: "/features/export" },
    ],
  },
  {
    title: "Guides",
    links: [
      { label: "Android app guide", href: "/guides/make-android-app-with-ai" },
      { label: "App cost guide", href: "/guides/app-cost-in-india" },
      { label: "No-code guide", href: "/guides/make-app-without-coding" },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "About", href: "/about" },
      { label: "India", href: "/india" },
      { label: "Support", href: `mailto:${SUPPORT_EMAIL}` },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", href: "/privacy" },
      { label: "Terms", href: "/terms" },
      { label: "Refunds", href: "/refund" },
    ],
  },
]

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto max-w-7xl px-6 pt-12 pb-8 lg:px-10 lg:pt-16">
        <div className="grid gap-10 lg:grid-cols-[1fr_2fr] lg:gap-16">
          <div>
            <Link href="/" className="inline-flex">
              <Logo />
            </Link>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">
              Describe an app and run it on your phone.
            </p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4">
            {GROUPS.map((group) => (
              <div key={group.title}>
                <h2 className="text-sm font-medium">{group.title}</h2>
                <ul className="mt-2 text-sm text-muted-foreground sm:mt-3">
                  {group.links.map((l) => (
                    <li key={l.href}>
                      {/* Tall rows on phones so neighbouring links are easy to tap. */}
                      <Link href={l.href} className="flex min-h-11 items-center hover:text-foreground sm:min-h-8">
                        <span className="ulink">{l.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <p className="mt-10 border-t border-border pt-6 text-sm text-muted-foreground lg:mt-14">
          © {new Date().getFullYear()} Tendril
        </p>
      </div>
    </footer>
  )
}
