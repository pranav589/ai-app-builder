import { ContentPage } from "@/components/home/content-page"
import { JsonLd } from "@/components/json-ld"
import { OPERATOR, SITE_URL } from "@/lib/site"

const LONG_DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })

interface GuidePageProps {
  title: string
  description: string
  path: string
  /** ISO dates, such as 2026-12-30. Pass `updated` once the text has changed after publishing. */
  published: string
  updated?: string
  lead: string
  children: React.ReactNode
}

/** A guide: the shared page frame with its author, date and Article structured data. */
export function GuidePage({ title, description, path, published, updated = published, lead, children }: GuidePageProps) {
  const article = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: title,
    description,
    datePublished: published,
    dateModified: updated,
    mainEntityOfPage: `${SITE_URL}${path}`,
    image: `${SITE_URL}/opengraph-image`,
    author: { "@type": "Person", name: OPERATOR, url: `${SITE_URL}/about` },
    publisher: { "@type": "Organization", name: "Tendril", url: SITE_URL },
  }
  return (
    <ContentPage
      title={title}
      lead={lead}
      byline={
        <>
          By {OPERATOR}, who builds Tendril. Updated <time dateTime={updated}>{LONG_DATE.format(new Date(updated))}</time>.
        </>
      }
    >
      <JsonLd data={article} />
      {children}
    </ContentPage>
  )
}
