const LIT = { background: "var(--lit)" }

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-[220px] md:h-[280px] items-center justify-center overflow-hidden rounded-[calc(var(--r-lg)-12px)]" style={LIT}>
      {children}
    </div>
  )
}

const WINDOW = "zoom w-[78%] rounded-(--r-md) bg-[#161616] p-4 shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_24px_40px_-20px_rgba(0,0,0,0.6)]"

const STEPS = [
  {
    title: "Describe",
    body: "Write what the app does in plain words. Attach a design reference if you have one.",
    visual: (
      <Panel>
        <div className={WINDOW}>
          <p className="text-[15px] leading-snug">A budget that tells me what is left for today.</p>
          <div className="mt-[18px] flex items-center justify-between gap-3 border-t border-white/[0.08] pt-3 text-[12.5px] text-muted-foreground">
            <span>Attach · Design</span>
            <span className="shrink-0 rounded-(--r-sm) bg-(image:--lit-button) px-3 py-1.5 font-medium text-primary-foreground">Build it</span>
          </div>
        </div>
      </Panel>
    ),
  },
  {
    title: "Watch it build",
    body: "The agent designs the screens, writes the code and bundles a real Expo app.",
    visual: (
      <Panel>
        <div className={`${WINDOW} flex flex-col gap-[11px] font-mono text-[12.5px] text-[#b9bab5]`}>
          <p className="flex gap-2"><span className="text-primary">✓</span>Designed 3 screens</p>
          <p className="flex gap-2"><span className="text-primary">✓</span>Wrote HabitList.tsx</p>
          <p className="flex items-center gap-2 text-[#f1f1ef]">
            <span className="ping-soft mx-[3px] size-2 rounded-full bg-primary" />
            Bundling for Expo
          </p>
          <div className="h-1 overflow-hidden rounded bg-white/10">
            <div className="fill-bar h-full rounded bg-primary" />
          </div>
        </div>
      </Panel>
    ),
  },
  {
    title: "Scan to run",
    body: "Open the QR code on your phone. Every change you ask for lands there too.",
    visual: (
      <Panel>
        <div className="zoom flex items-center gap-3.5 rounded-(--r-md) bg-[#f1f1ef] p-3.5 text-[#1c1c1c] shadow-[0_24px_40px_-20px_rgba(0,0,0,0.6)]">
          <svg width="92" height="92" viewBox="0 0 29 29" role="img" aria-label="QR code">
            <rect width="29" height="29" fill="#f1f1ef" />
            <path fill="#1c1c1c" fillRule="evenodd" d="M1 1h7v7H1zM2 2v5h5V2zM21 1h7v7h-7zM22 2v5h5V2zM1 21h7v7H1zM2 22v5h5v-5z" />
            <path fill="#1c1c1c" d="M3 3h3v3H3zM23 3h3v3h-3zM3 23h3v3H3zM11 1h2v2h-2zM15 3h2v2h-2zM11 5h2v2h-2zM17 7h2v2h-2zM1 11h2v2H1zM5 11h2v2H5zM11 11h4v2h-4zM17 11h2v2h-2zM21 11h2v2h-2zM25 13h3v2h-3zM9 15h2v2H9zM13 15h2v4h-2zM19 15h4v2h-4zM11 19h2v2h-2zM17 19h2v2h-2zM21 21h2v2h-2zM25 21h3v2h-3zM15 23h2v2h-2zM11 25h4v2h-4zM19 25h2v3h-2zM23 25h2v2h-2zM1 15h4v2H1z" />
          </svg>
          <p className="text-sm leading-snug">
            <b className="font-semibold">Open on your phone</b>
            <br />
            <span className="text-[#4a4b47]">Updates arrive live</span>
          </p>
        </div>
      </Panel>
    ),
  },
]

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-16 bg-(--stone) text-(--stone-ink)">
      <div className="mx-auto max-w-7xl px-6 py-16 sm:py-24 lg:px-10 lg:py-28">
        <h2 className="max-w-3xl text-4xl leading-[1.06] font-medium tracking-[-0.035em] sm:text-5xl">
          From one sentence to an app on your phone
        </h2>
        <div className="mt-8 grid sm:mt-14 grid-cols-1 gap-5 md:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.title} className="lift flex flex-col rounded-(--r-lg) bg-background p-3 text-foreground">
              {s.visual}
              <div className="px-3.5 pt-5 pb-4">
                <h3 className="text-xl font-medium tracking-[-0.02em]">{s.title}</h3>
                <p className="mt-2.5 text-base leading-normal text-muted-foreground">{s.body}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
