"use client"

import { Analytics, type BeforeSend } from "@vercel/analytics/next"

import { publicPageUrl } from "@/lib/analytics"

const beforeSend: BeforeSend = (event) => {
  const url = publicPageUrl(event.url)
  return url ? { ...event, url } : null
}

/** Visit counts for the public pages. */
export function SiteAnalytics() {
  return <Analytics beforeSend={beforeSend} />
}
