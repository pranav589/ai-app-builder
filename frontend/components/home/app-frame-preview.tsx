import { Check } from "lucide-react"

const HABITS = [
  { label: "Read 20 pages", done: true },
  { label: "Run 5 km", done: true },
  { label: "Morning pages", done: false },
]

const STEPS = [
  { text: "Reading your prompt", cls: "step-in-1" },
  { text: "Designing the Today screen", cls: "step-in-2" },
  { text: "Writing HabitList.tsx", cls: "step-in-3" },
  { text: "Bundled. Scan to open.", cls: "step-in-4" },
]

function ProductPhone() {
  return (
    <div className="h-[560px] w-[264px] rounded-[38px] bg-black p-[9px] ring-1 ring-white/10">
      <div className="size-full rounded-[30px] bg-[#f1f1ef] px-5 pt-9 text-[#1c1c1c]">
        <p className="font-mono text-[10.5px] tracking-[0.08em] text-[#4a4b47]">TUE 1 DEC</p>
        <p className="mt-1 text-[30px] font-semibold tracking-[-0.03em]">Today</p>
        <div className="step-in-3 mt-4 flex items-end gap-3">
          <span className="text-[64px] leading-[0.85] font-medium tracking-[-0.05em]">12</span>
          <span className="pb-[3px] text-[13px] leading-tight text-[#4a4b47]">
            day
            <br />
            streak
          </span>
        </div>
        <div className="step-in-2 mt-5">
          {HABITS.map((h, i) => (
            <div
              key={h.label}
              className={`flex h-[50px] items-center justify-between text-[15px] ${i < HABITS.length - 1 ? "border-b border-[#1c1c1c]/10" : ""}`}
            >
              <span>{h.label}</span>
              {h.done ? (
                <span className="flex size-[22px] items-center justify-center rounded-full bg-[#5d725c]">
                  <Check className="size-3 text-[#f1f1ef]" strokeWidth={3.2} />
                </span>
              ) : (
                <span className="size-[22px] rounded-full border-[1.5px] border-[#1c1c1c]/30" />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The product, drawn as live markup: the agent building an app, in a lit frame that fades into the page. Phones get only the finished app; the steps are shown further down the page. */
export function AppFramePreview() {
  return (
    <div
      className="relative mx-auto h-[440px] w-full max-w-[1280px] overflow-hidden rounded-t-[22px] [mask-image:linear-gradient(#000_80%,transparent)]"
      style={{ background: "var(--lit)" }}
    >
      <div className="absolute top-[34px] left-1/2 h-[520px] w-[880px] max-w-[calc(100%-32px)] -translate-x-1/2 overflow-hidden rounded-[16px] bg-[#161616] shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_40px_80px_-30px_rgba(0,0,0,0.7)]">
        <div className="flex h-11 items-center gap-3.5 border-b border-white/[0.07] px-4">
          <span className="flex gap-1.5" aria-hidden>
            <i className="size-2.5 rounded-full bg-white/15" />
            <i className="size-2.5 rounded-full bg-white/15" />
            <i className="size-2.5 rounded-full bg-white/15" />
          </span>
          <span className="text-[13px] font-medium text-[#e9e9e6]">Habit Tracker</span>
          <span className="flex-1" />
          <span className="font-mono text-xs text-[#a3a49f]">Expo · iOS</span>
        </div>
        <div className="grid h-[476px] grid-cols-1 md:grid-cols-[330px_1fr]">
          <div className="hidden flex-col gap-3.5 border-r border-white/[0.07] p-[18px] text-sm leading-snug md:flex">
            <p className="rounded-(--r-md) bg-[#262626] px-3.5 py-3 text-[#f1f1ef]">
              A habit tracker with a streak I can see at a glance.
            </p>
            <ul className="flex flex-col gap-2.5 px-0.5 py-1 font-mono text-[12.5px] text-[#b9bab5]">
              {STEPS.map((s, i) => (
                <li key={s.text} className={`${s.cls} flex gap-2 ${i === STEPS.length - 1 ? "text-[#f1f1ef]" : ""}`}>
                  <span className="text-primary">✓</span>
                  {s.text}
                </li>
              ))}
            </ul>
            <p className="step-in-4 rounded-(--r-md) bg-[#22262a] px-3.5 py-3 text-[#e9e9e6]">
              Done. Three screens and a 12-day streak, ready on your phone.
            </p>
          </div>
          <div className="flex justify-center bg-[#1e1e1e] pt-6">
            <ProductPhone />
          </div>
        </div>
      </div>
    </div>
  )
}
