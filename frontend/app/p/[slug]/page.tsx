import { cache } from "react"
import { notFound } from "next/navigation"
import Link from "next/link"
import { NOINDEX, pageMetadata } from "@/lib/seo"
import { serverFetch } from "@/lib/server-api"
import { SiteHeader } from "@/components/home/site-header"
import { Button } from "@/components/ui/button"
import { PublicAppPlayer, type PublicProjectPayload } from "@/components/home/public-app-player"
import { RemixButton } from "@/components/home/remix-button"

export const dynamic = "force-dynamic"

const loadPublicProject = cache(async (slug: string): Promise<PublicProjectPayload | null> => {
  const res = await serverFetch<PublicProjectPayload>(`/api/public/projects/${encodeURIComponent(slug)}`)
  if (res.status === 404) return null
  // Any other failure is ours and passes: a 404 here would tell search engines the page is gone.
  if (!res.ok || !res.data) throw new Error(`Couldn't load the app: ${res.error}`)
  return res.data
})

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const data = await loadPublicProject(slug)
  // Someone who shares their app picked "Anyone with the link", not a search listing. Only our own templates are indexed.
  if (!data?.isTemplate) return { title: data?.name ?? "App preview", robots: NOINDEX }
  return pageMetadata({
    title: `${data.name}, a React Native app template`,
    description: `${data.tagline ? `${data.tagline}. ` : ""}Try the ${data.name} app in your browser, then copy it and change it by describing what you want.`,
    path: `/p/${slug}`,
  })
}

export default async function PublicAppPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const data = await loadPublicProject(slug)
  if (!data) notFound()

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <section className="mx-auto flex max-w-5xl flex-col items-center gap-8 px-6 py-16 text-center lg:px-10">
        <div>
          <h1 className="text-3xl font-medium tracking-[-0.03em]">{data.name}</h1>
          {data.tagline && <p className="mt-2 text-lg">{data.tagline}</p>}
          <p className="mt-2 text-base text-muted-foreground">
            Try it out below — this is a live, interactive preview.
          </p>
        </div>

        <PublicAppPlayer data={data} className="aspect-[34/70] w-[340px] max-w-full" />

        {data.isTemplate && (
          <div className="max-w-xl">
            <h2 className="text-xl font-medium tracking-[-0.02em]">Screens in this template</h2>
            <p className="mt-2 text-base text-muted-foreground">{data.screens.map((s) => s.name).join(", ")}</p>
            <Link href="/templates" className="mt-3 inline-block text-sm underline underline-offset-4">See all templates</Link>
          </div>
        )}

        <div>
          {data.isTemplate ? (
            <RemixButton slug={slug} className="h-11 rounded-(--r-sm) px-6 text-base" />
          ) : (
            <>
              <p className="mb-3 text-sm text-muted-foreground">Want to build something like this?</p>
              <Button className="h-11 rounded-(--r-sm) px-6 text-base" nativeButton={false} render={<Link href="/">Start building for free</Link>} />
            </>
          )}
        </div>
      </section>
    </div>
  )
}
