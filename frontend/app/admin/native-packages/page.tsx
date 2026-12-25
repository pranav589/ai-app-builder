import type { Metadata } from "next"

import { NativePackages } from "@/components/admin/native-packages"

export const metadata: Metadata = { title: "Native packages — Tendril", robots: { index: false } }

export default function NativePackagesPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-16">
      <h1 className="text-3xl font-medium tracking-tight">Native packages</h1>
      <NativePackages />
    </main>
  )
}
