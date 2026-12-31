import { buttonVariants } from "@/components/ui/button"

const STEPS = ["Reading your prompt", "Designing the Today screen", "Writing HabitList.tsx", "Bundled. Scan to open."]

/** The page's last word: the call to action beside the finished state of a build. */
export function CloseSection() {
  return (
    <section className="border-t border-border">
      <div className="mx-auto grid max-w-7xl items-center gap-10 px-6 py-16 sm:gap-14 sm:py-24 lg:grid-cols-2 lg:gap-16 lg:px-10 lg:py-32">
        <div className="flex flex-col items-start gap-7 sm:gap-9">
          <h2 className="text-[2.75rem] leading-none font-medium tracking-[-0.045em] sm:text-6xl lg:text-7xl">
            Your app is one prompt away
          </h2>
          <a href="#top" className={buttonVariants({ className: "h-13.5 rounded-xl px-6 text-base" })}>
            Start building
          </a>
        </div>

        <div className="relative flex h-[360px] pb-10 sm:h-[420px] sm:pb-0 items-center justify-center overflow-hidden rounded-(--r-lg)" style={{ background: "var(--lit)" }}>
          <div className="w-[82%] max-w-md rounded-(--r-md) bg-[#161616] p-5 shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_30px_50px_-24px_rgba(0,0,0,0.7)]">
            <p className="text-[15px] leading-snug">A habit tracker with a streak I can see at a glance.</p>
            <ul className="mt-5 flex flex-col gap-2.5 border-t border-white/[0.08] pt-4 font-mono text-[12.5px] text-[#b9bab5]">
              {STEPS.map((s, i) => (
                <li key={s} className={`flex gap-2 ${i === STEPS.length - 1 ? "text-[#f1f1ef]" : ""}`}>
                  <span className="text-primary">✓</span>
                  {s}
                </li>
              ))}
            </ul>
          </div>
          <div className="absolute right-[7%] bottom-[6%] sm:bottom-[9%] flex items-center gap-3 rounded-(--r-md) bg-(--stone) p-2.5 pr-4 text-(--stone-ink) shadow-[0_16px_32px_-16px_rgba(0,0,0,0.6)]">
            <span className="flex size-10 items-center justify-center rounded-(--r-sm) bg-(--stone-ink) font-mono text-sm text-primary">QR</span>
            <p className="text-sm leading-tight">
              <b className="font-semibold">Ready</b>
              <br />
              <span className="text-xs text-[#2f2e2c]">Scan to open</span>
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
