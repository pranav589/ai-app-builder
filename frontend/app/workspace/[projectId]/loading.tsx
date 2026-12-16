import { defaultDevice } from "@app/shared/preview/devices"
import { PREVIEW_MAX_SCALE, PREVIEW_PAD, previewFrameHeight, SCREEN_WIDTH } from "@/components/workspace/dummy-data"
import { Skeleton } from "@/components/ui/skeleton"

// The phone the preview opens with, sized by the preview's own fit rule (in CSS, as there is nothing to measure yet).
const FRAME_HEIGHT = previewFrameHeight(defaultDevice("ios"))
const PHONE_WIDTH = `min(${SCREEN_WIDTH * PREVIEW_MAX_SCALE}px, 100cqw - ${PREVIEW_PAD * 2}px, (100cqh - ${PREVIEW_PAD * 2}px) * ${SCREEN_WIDTH / FRAME_HEIGHT})`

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
        <div className="@container hidden min-w-0 flex-1 flex-col lg:flex">
          <div className="flex min-h-0 flex-1 items-center justify-center [container-type:size]">
            <Skeleton
              // The frame's 44px corners, as shares of its own size so they shrink with it.
              style={{ width: PHONE_WIDTH, aspectRatio: `${SCREEN_WIDTH} / ${FRAME_HEIGHT}`, borderRadius: `${(44 / SCREEN_WIDTH) * 100}% / ${(44 / FRAME_HEIGHT) * 100}%` }}
            />
          </div>
          {/* The room the preview keeps under the phone: screen arrows, device controls and, on a narrow stage, the QR button. */}
          <div className="h-9 shrink-0" />
          <div className="h-11 shrink-0" />
          <div className="h-18 shrink-0 @3xl:hidden" />
        </div>
      </div>
    </div>
  )
}
