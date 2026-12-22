"use client"

import * as React from "react"
import { AlertCircle, BellRing, CheckCircle2, ChevronDown, ExternalLink, FileUp } from "lucide-react"

import type { StoreSettingsView } from "@app/shared/api-types"
import { Button } from "@/components/ui/button"
import { CodeBlockCopyButton } from "@/components/ui/code-block"
import { Spinner } from "@/components/ui/spinner"
import { useTestPush, useUpdateStoreSettings } from "@/hooks/use-store-settings"
import { getApiErrorMessage } from "@/lib/api-client"

type Push = NonNullable<StoreSettingsView["push"]>

const link = "font-medium text-primary underline-offset-4 hover:underline"

/** The Firebase setup a published Android app needs for push, with a test push at the end. Previews need none of it. */
export function PushSetup({ projectId, push }: { projectId: string; push: Push }) {
  // Collapsed by default: the steps are long and only matter once the app is heading for the stores.
  const [open, setOpen] = React.useState(Boolean(push.firebaseProblem))
  return (
    <section className="space-y-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 text-sm font-medium"
      >
        <BellRing className="size-4" /> Push notifications (Android)
        {push.firebaseProject && !push.firebaseProblem && <CheckCircle2 className="size-3.5 text-primary" />}
        <ChevronDown className={`ml-auto size-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {push.rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">They already work in the Tendril app. Your own app needs a free Firebase project:</p>
          <ol className="list-decimal space-y-3 pl-5 text-sm">
            <li className="space-y-1">
              <p>
                In the{" "}
                <a href="https://console.firebase.google.com" target="_blank" rel="noreferrer" className={link}>
                  Firebase console <ExternalLink className="inline size-3" />
                </a>
                , create a project and add an Android app with this package:
              </p>
              <p className="flex items-center gap-1 font-mono text-xs">
                {push.packageName} <CodeBlockCopyButton value={push.packageName} />
              </p>
            </li>
            <li className="space-y-1">
              <p>Download its google-services.json and upload it here.</p>
              <GoogleServicesUpload projectId={projectId} push={push} />
            </li>
            <li>Make a new Android build: the file goes into the app.</li>
            <li>
              <p>
                In Firebase, open Project settings, then Service accounts, and generate a new private key. On{" "}
                <a href="https://expo.dev" target="_blank" rel="noreferrer" className={link}>
                  expo.dev <ExternalLink className="inline size-3" />
                </a>
                , open this app&apos;s project (there after its first build), then Credentials, Android, and upload that key as the FCM V1 service
                account key. Tendril never sees it.
              </p>
            </li>
            <li className="space-y-1">
              <p>Install the build, sign in with your Tendril email and allow notifications. Then:</p>
              <TestPush projectId={projectId} />
            </li>
          </ol>
        </>
      )}
    </section>
  )
}

function GoogleServicesUpload({ projectId, push }: { projectId: string; push: Push }) {
  const update = useUpdateStoreSettings(projectId)
  const inputRef = React.useRef<HTMLInputElement>(null)
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={update.isPending} onClick={() => inputRef.current?.click()}>
          {update.isPending ? <Spinner /> : <FileUp />} {push.firebaseProject ? "Replace" : "Upload"}
        </Button>
        {push.firebaseProject && !push.firebaseProblem && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-primary" /> Firebase project {push.firebaseProject}
          </span>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) update.mutate({ googleServices: await file.text() })
        }}
      />
      {push.firebaseProblem && <p className="text-xs text-destructive">{push.firebaseProblem}</p>}
      {update.isError && <p className="text-xs text-destructive">{getApiErrorMessage(update.error, "The upload didn't work.")}</p>}
    </div>
  )
}

function TestPush({ projectId }: { projectId: string }) {
  const test = useTestPush(projectId)
  return (
    <div className="space-y-1">
      <Button type="button" variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
        {test.isPending ? <Spinner /> : <BellRing />} Send test push
      </Button>
      {test.isSuccess && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <CheckCircle2 className="size-3.5 text-primary" /> Sent to {test.data.sent === 1 ? "your phone" : `${test.data.sent} phones`}. It should arrive in a few seconds.
        </p>
      )}
      {test.isError && (
        <p className="flex items-start gap-1 text-xs text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" /> {getApiErrorMessage(test.error, "The test push didn't go out.")}
        </p>
      )}
    </div>
  )
}
