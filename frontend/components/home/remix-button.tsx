"use client"

import { Shuffle } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useRemixProject } from "@/hooks/use-remix-project"

/** Copies a public app into the visitor's own projects, signing them up first if needed. */
export function RemixButton({ slug, disabled, className }: { slug: string | null; disabled?: boolean; className?: string }) {
  const remix = useRemixProject()
  return (
    <>
      {remix.error && <p role="alert" className="text-sm text-destructive">{remix.error}</p>}
      <Button disabled={disabled || remix.isPending} onClick={() => slug && remix.remix(slug)} className={className}>
        {remix.isPending ? <Spinner /> : <Shuffle />} Remix this app
      </Button>
    </>
  )
}
