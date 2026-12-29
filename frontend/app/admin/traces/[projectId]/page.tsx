import type { Metadata } from "next"

import { SessionView } from "@/components/admin/traces/session-view"

export const metadata: Metadata = { title: "Session trace — Tendril", robots: { index: false } }

export default async function SessionTracePage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  return (
    <main className="mx-auto max-w-[100rem] px-6 py-8">
      <SessionView projectId={projectId} />
    </main>
  )
}
