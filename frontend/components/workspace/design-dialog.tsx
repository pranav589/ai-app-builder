"use client"

import * as React from "react"
import { useMutation } from "@tanstack/react-query"
import { AlertCircle, RotateCcw, Upload } from "lucide-react"

import { apiClient, getApiErrorMessage } from "@/lib/api-client"
import { DEFAULT_DESIGN_MD } from "@app/shared/agent/default-design"
import { DESIGN_DOC_ACCEPT, validateDesignDoc } from "@app/shared/project-rules"
import { PresetList } from "@/components/design/preset-list"
import { useDesignPresets } from "@/hooks/use-design-presets"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function DesignDialog({
  open,
  onOpenChange,
  projectId,
  initialDesignDoc,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  projectId: string
  initialDesignDoc: string | null
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = React.useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async (designDoc: string | null) => {
      const res = await apiClient.put<{ designDoc: string | null }>(
        `/api/projects/${encodeURIComponent(projectId)}/design`,
        { designDoc }
      )
      return res.data.designDoc
    },
  })

  const current = mutation.isSuccess ? mutation.data : initialDesignDoc
  const { data: presets } = useDesignPresets(open)
  const activePreset = current ? presets?.find((p) => p.md === current) : undefined
  const error = fileError ?? (mutation.isError ? getApiErrorMessage(mutation.error, "Couldn't save the design file.") : null)

  const onPick = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    const problem = validateDesignDoc(text)
    setFileError(problem ?? null)
    if (!problem) mutation.mutate(text)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Design system</DialogTitle>
          <DialogDescription>
            Pick a design or upload your own design.md, and every screen the AI builds or edits follows it. It applies to what you build next; screens already made aren&apos;t rewritten.
          </DialogDescription>
        </DialogHeader>

        <PresetList
          className="max-h-56 overflow-auto"
          selectedId={activePreset?.id}
          disabled={mutation.isPending}
          onSelect={(p) => {
            setFileError(null)
            mutation.mutate(p.md)
          }}
        />

        <p className="text-sm font-medium">
          {activePreset ? `Using ${activePreset.name}` : current ? "Using your design.md" : "Using the default design"}
        </p>
        <pre className="max-h-72 overflow-auto rounded-(--r-sm) border border-border bg-muted/40 p-3 text-xs leading-relaxed whitespace-pre-wrap">
          {current ?? DEFAULT_DESIGN_MD}
        </pre>

        <input
          ref={inputRef}
          type="file"
          accept={DESIGN_DOC_ACCEPT}
          className="hidden"
          onChange={(e) => {
            void onPick(e.target.files?.[0])
            e.target.value = ""
          }}
        />
        <div className="flex items-center gap-2">
          <Button type="button" disabled={mutation.isPending} onClick={() => inputRef.current?.click()}>
            {mutation.isPending ? <Spinner className="size-4" /> : <Upload />}
            {current ? "Replace design.md" : "Upload design.md"}
          </Button>
          {current && (
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => mutation.mutate(null)}>
              <RotateCcw /> Use default
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
