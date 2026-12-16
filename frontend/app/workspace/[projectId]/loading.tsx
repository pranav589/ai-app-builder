import { Skeleton } from "@/components/ui/skeleton"

/** Shown the moment a project is clicked, while the server loads it; same outline as WorkspaceShell so nothing jumps. */
export default function WorkspaceLoading() {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background" role="status" aria-label="Opening your workspace">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-3 sm:px-4">
        <Skeleton className="h-5 w-44" />
        <Skeleton className="h-8 w-28" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-full flex-col gap-4 p-4 lg:w-[30%] lg:min-w-[340px] lg:border-r lg:border-border">
          <Skeleton className="ml-auto h-12 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-auto h-28 w-full" />
        </div>
        <div className="hidden flex-1 items-center justify-center p-6 lg:flex">
          <Skeleton className="aspect-[9/19] h-full max-h-[720px] rounded-[2.5rem]" />
        </div>
      </div>
    </div>
  )
}
