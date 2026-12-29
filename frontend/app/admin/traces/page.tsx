import type { Metadata } from "next"

import { TracesHome } from "@/components/admin/traces/traces-home"

export const metadata: Metadata = { title: "Agent traces — Tendril", robots: { index: false } }

export default function TracesPage() {
  return (
    <main className="mx-auto max-w-7xl space-y-6 px-6 py-10">
      <h1 className="text-3xl font-medium tracking-tight">Agent traces</h1>
      <TracesHome />
    </main>
  )
}
