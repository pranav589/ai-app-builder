import Link from "next/link"

import { SUPPORT_EMAIL } from "@/lib/site"

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-6 py-8 sm:flex-row lg:px-10">
        <p className="font-mono text-xs text-muted-foreground">© {new Date().getFullYear()} Tendril</p>
        <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <Link href="/privacy" className="ulink hover:text-foreground">Privacy</Link>
          <Link href="/terms" className="ulink hover:text-foreground">Terms</Link>
          <Link href="/refund" className="ulink hover:text-foreground">Refunds</Link>
          <a href={`mailto:${SUPPORT_EMAIL}`} className="ulink hover:text-foreground">Support</a>
        </div>
      </div>
    </footer>
  )
}
