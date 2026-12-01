"use client"

import { Card, CardContent } from "@/components/ui/card"
import { CardPreview } from "./card-preview"
import type { PublicProject } from "./types"

export function PublicProjectCard({ app, onPreview }: { app: PublicProject; onPreview: (slug: string) => void }) {
  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={() => onPreview(app.publicSlug)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onPreview(app.publicSlug)
      }}
      className="lift cursor-pointer gap-0 overflow-hidden rounded-(--r-lg) border-0 bg-secondary p-0 ring-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <CardContent className="px-7 pt-7 pb-6">
        <h3 className="truncate text-xl font-medium tracking-[-0.02em]">{app.name}</h3>
        {app.tagline && <p className="mt-2 line-clamp-2 text-[15px] leading-snug text-muted-foreground">{app.tagline}</p>}
      </CardContent>
      <CardPreview projectId={app.id} name={app.name} previewScreens={app.previewScreens} />
    </Card>
  )
}
