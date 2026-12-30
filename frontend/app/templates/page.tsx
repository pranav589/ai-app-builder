import Link from "next/link"

import { ContentPage } from "@/components/home/content-page"
import { pageMetadata } from "@/lib/seo"
import { loadTemplates } from "@/lib/templates"

export const revalidate = 3600

export const metadata = pageMetadata({
  title: "Mobile app templates",
  description: "Ready React Native app templates for habits, budgets, workouts, recipes, shops and more. Try each one in your browser, then make it yours.",
  path: "/templates",
})

export default async function TemplatesPage() {
  const templates = await loadTemplates()
  return (
    <ContentPage
      title="Mobile app templates"
      lead="Each template is a working app. Try it in your browser, then copy it into your own project and change it by describing what you want."
    >
      <ul className="pt-10">
        {templates.map((t) => (
          <li key={t.publicSlug} className="ml-0! list-none! border-t border-border py-5">
            <Link href={`/p/${t.publicSlug}`} className="text-xl font-medium tracking-[-0.02em]">{t.name}</Link>
            {t.tagline && <p className="mt-1">{t.tagline}</p>}
          </li>
        ))}
      </ul>
      <p>Not sure where to begin? Read <Link href="/guides/make-app-without-coding">how to make an app without coding</Link>.</p>
      {templates.length === 0 && <p>The templates couldn&apos;t be loaded. You can also find them in the gallery on the <Link href="/#gallery">home page</Link>.</p>}
    </ContentPage>
  )
}
