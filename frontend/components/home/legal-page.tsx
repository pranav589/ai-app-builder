import { SiteHeader } from "@/components/home/site-header"
import { SiteFooter } from "@/components/home/site-footer"
import { LEGAL_UPDATED } from "@/lib/site"

/** Shared frame for Terms, Privacy and Refunds: pass `<h2>` sections and paragraphs as children. */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main className="flex-1 px-6 py-16 lg:px-10">
        <article className="mx-auto max-w-2xl space-y-4 text-sm leading-relaxed text-muted-foreground [&_a]:text-foreground [&_a]:underline [&_h2]:pt-6 [&_h2]:text-base [&_h2]:font-medium [&_h2]:text-foreground [&_li]:ml-5 [&_li]:list-disc [&_strong]:font-medium [&_strong]:text-foreground">
          <h1 className="text-3xl font-medium tracking-tight text-foreground">{title}</h1>
          <p className="font-mono text-xs">Last updated {LEGAL_UPDATED}</p>
          {children}
        </article>
      </main>
      <SiteFooter />
    </div>
  )
}
