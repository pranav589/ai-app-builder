import type { Metadata } from "next"

/** Title, description, canonical address and share card for one public page. Each page states its own `path`: a canonical set in the root layout would point every page at the home page. */
export function pageMetadata({ title, description, path }: { title: string; description: string; path: string }): Metadata {
  // The home page's title already names Tendril; the others get it from the root layout's template.
  const pageTitle = path === "/" ? { absolute: title } : title
  return {
    title: pageTitle,
    description,
    alternates: { canonical: path },
    // Setting openGraph drops the image Next would take from app/opengraph-image.tsx, so it is named here.
    openGraph: { type: "website", siteName: "Tendril", locale: "en_IN", url: path, title, description, images: ["/opengraph-image"] },
    twitter: { card: "summary_large_image", title, description, images: ["/opengraph-image"] },
  }
}

/** For pages only the signed-in user or someone with the link should reach. robots.txt must not block them, or this is never read. */
export const NOINDEX: Metadata["robots"] = { index: false }
