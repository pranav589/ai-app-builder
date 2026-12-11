"use client"

import { AlertTriangle } from "lucide-react"

import { useSecurityReport } from "@/hooks/use-security-report"

/** Before publishing a connected app: who can read and change each collection, with the problems first. */
export function SecurityReportNote({ projectId }: { projectId: string }) {
  const { data } = useSecurityReport(projectId)
  if (!data?.connected || !data.collections.length) return null
  return (
    <details open={data.issues.length > 0} className="shrink-0 rounded-(--r-md) border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <AlertTriangle className="size-3.5 shrink-0 text-amber-500" />
        {data.issues.length === 0 ? "Data access checked: no problems" : "Data access: worth a look"}
      </summary>
      {data.issues.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {data.issues.map((i) => (
            <li key={i.id}>{i.message}</li>
          ))}
        </ul>
      )}
      <table className="mt-2 w-full text-left text-muted-foreground">
        <thead>
          <tr><th className="font-medium">Collection</th><th className="font-medium">Read</th><th className="font-medium">Create</th><th className="font-medium">Edit</th><th className="font-medium">Delete</th></tr>
        </thead>
        <tbody>
          {data.collections.map((c) => (
            <tr key={c.name}><td className="font-mono">{c.name}</td><td>{c.read}</td><td>{c.create}</td><td>{c.update}</td><td>{c.delete}</td></tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}
