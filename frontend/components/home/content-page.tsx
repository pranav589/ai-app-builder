import Link from "next/link"

import { SiteHeader } from "@/components/home/site-header"
import { SiteFooter } from "@/components/home/site-footer"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Shared frame for the public information pages: a heading, a short answer, `<h2>` sections, then the way into the builder. Guides pass a `byline`. */
export function ContentPage({ title, lead, byline, children }: { title: string; lead: string; byline?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main className="flex-1 px-6 py-16 sm:py-20 lg:px-10">
        <article className="mx-auto max-w-3xl">
          <h1 className="text-4xl leading-[1.06] font-medium tracking-[-0.035em] text-balance sm:text-5xl">{title}</h1>
          <p className="mt-6 text-lg leading-relaxed text-muted-foreground">{lead}</p>
          {byline && <p className="mt-4 text-sm text-muted-foreground">{byline}</p>}
          <div className="space-y-4 text-base leading-relaxed text-muted-foreground [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4 [&_code]:font-mono [&_code]:text-sm [&_code]:text-foreground [&_h2]:pt-10 [&_h2]:text-2xl [&_h2]:font-medium [&_h2]:tracking-[-0.02em] [&_h2]:text-foreground [&_li]:ml-5 [&_ol]:space-y-2 [&_ol>li]:list-decimal [&_strong]:font-medium [&_strong]:text-foreground [&_td]:border-t [&_td]:border-border [&_td]:py-3 [&_td]:pr-4 [&_th]:py-3 [&_th]:pr-4 [&_th]:text-left [&_th]:font-medium [&_th]:text-foreground [&_ul]:space-y-2 [&_ul>li]:list-disc">
            {children}
          </div>
          <Link href="/" className={cn(buttonVariants(), "mt-14 h-11 rounded-(--r-sm) px-6 text-base")}>
            Describe your app
          </Link>
        </article>
      </main>
      <SiteFooter />
    </div>
  )
}
