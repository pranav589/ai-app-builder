"use client"

import { Check, Copy, Fingerprint, Mail, MessageCircle, MoreHorizontal } from "lucide-react"
import { cn } from "cn"

// What an Android phone draws for the system UI an app asks for (Material 3), as app-preview.tsx draws the iOS
// versions: an alert is a left-aligned dialog with text buttons at the right, the share and action choices are
// bottom sheets with a drag handle, and biometrics is the system prompt at the bottom with a fingerprint.

export type AndroidAction = { label: string; value: string; style?: "cancel" | "destructive" | "default" }

const accent = (dark: boolean) => (dark ? "text-[#d0bcff]" : "text-[#6750a4]")
const surface = (dark: boolean) => (dark ? "bg-[#2b2930] text-[#e6e0e9]" : "bg-[#ece6f0] text-[#1d1b20]")

// An alert as Expo Go's Android draws it (measured on an emulator): a near-square white dialog, dark title and message,
// and upper-case text buttons in the system blue. React Native puts a third button on the left (the neutral one).
const ALERT_BLUE = "text-[#1b73b4]"

export function AndroidAlert({ title, message, actions, dark, onChoose }: { title: string; message?: string; actions: AndroidAction[]; dark: boolean; onChoose: (value: string) => void }) {
  const neutral = actions.length === 3 ? actions[0] : undefined
  const rest = actions.length === 3 ? actions.slice(1) : actions
  const button = (a: AndroidAction) => (
    <button key={a.value} type="button" onClick={() => onChoose(a.value)} className={cn("h-9 min-w-16 px-2 text-[14px] font-medium tracking-[0.07em] uppercase active:bg-black/10", ALERT_BLUE)}>
      {a.label}
    </button>
  )
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 animate-in fade-in-0 duration-150">
      <div role="alertdialog" aria-label={title} className={cn("w-[calc(100%-48px)] rounded-[4px] px-6 pt-5 pb-2 shadow-xl animate-in fade-in-0 duration-150", dark ? "bg-[#2c2c2c] text-[#f2f2f2]" : "bg-white text-[#212121]")}>
        <p className="text-[20px] leading-7 font-medium">{title}</p>
        {message && <p className="mt-3 text-[16px] leading-6 opacity-80">{message}</p>}
        <div className="mt-8 -mr-2 -ml-2 flex items-center justify-between gap-1">
          <div>{neutral && button(neutral)}</div>
          <div className="flex gap-1">{rest.map(button)}</div>
        </div>
      </div>
    </div>
  )
}

const SHARE_TARGETS = [
  { v: "messages", label: "Messages", icon: MessageCircle, bg: "bg-[#1a73e8]" },
  { v: "mail", label: "Gmail", icon: Mail, bg: "bg-[#ea4335]" },
  { v: "copy", label: "Copy", icon: Copy, bg: "bg-[#5f6368]" },
  { v: "more", label: "More", icon: MoreHorizontal, bg: "bg-[#80868b]" },
]

/** The share sheet, or a list of choices (the Android stand-in for an iOS action sheet). */
export function AndroidSheet({ share, title, actions, appName, dark, onChoose }: { share?: string; title?: string; actions?: AndroidAction[]; appName: string; dark: boolean; onChoose: (value: string) => void }) {
  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end bg-black/32 animate-in fade-in-0 duration-150" onClick={() => onChoose("cancel")}>
      <div className={cn("rounded-t-[28px] px-4 pt-3 pb-6 animate-in slide-in-from-bottom-10 duration-300", surface(dark))} onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-4 h-1 w-8 rounded-full bg-current opacity-30" />
        {share !== undefined ? (
          <>
            <p className="text-[20px] leading-7">Sharing text</p>
            <p className="mt-3 mb-4 truncate rounded-2xl bg-black/10 px-4 py-4 text-[14px]" title={appName}>{share}</p>
            <div className="grid grid-cols-4 gap-2 text-center text-[12px]">
              {SHARE_TARGETS.map((o) => (
                <button key={o.v} type="button" onClick={() => onChoose(o.v)} className="flex flex-col items-center gap-1.5">
                  <span className={cn("flex size-12 items-center justify-center rounded-full text-white", o.bg)}>
                    <o.icon className="size-5" />
                  </span>
                  {o.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            {title && <p className="px-2 pb-2 text-[14px] opacity-70">{title}</p>}
            {actions?.map((a) => (
              <button key={a.value} type="button" onClick={() => onChoose(a.value)} className={cn("block h-14 w-full rounded-xl px-2 text-left text-[16px] active:bg-black/10", a.style === "destructive" && "text-[#b3261e]")}>
                {a.label}
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

export function AndroidBiometric({ state, dark }: { state: "scanning" | "done"; dark: boolean }) {
  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end bg-black/32 animate-in fade-in-0 duration-150">
      <div className={cn("rounded-t-[28px] px-6 pt-8 pb-10 text-center animate-in slide-in-from-bottom-10 duration-300", surface(dark))}>
        <p className="text-[22px]">Sign in</p>
        <p className="mt-1 text-[14px] opacity-70">Use your fingerprint to continue</p>
        <div className="mx-auto mt-8 flex size-16 items-center justify-center">
          {state === "scanning" ? <Fingerprint className={cn("size-14 animate-pulse", accent(dark))} strokeWidth={1.25} /> : <Check className="size-14 text-emerald-500 animate-in zoom-in-50 duration-200" strokeWidth={1.5} />}
        </div>
        <p className="mt-6 text-[14px] opacity-70">{state === "scanning" ? "Touch the fingerprint sensor" : "Fingerprint recognised"}</p>
      </div>
    </div>
  )
}
