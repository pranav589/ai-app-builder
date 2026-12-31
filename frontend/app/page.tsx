import { SiteHeader } from "@/components/home/site-header"
import { SiteFooter } from "@/components/home/site-footer"
import { PromptBox } from "@/components/home/prompt-box"
import { AppGallery } from "@/components/home/app-gallery"
import { AppFramePreview } from "@/components/home/app-frame-preview"
import { HowItWorks } from "@/components/home/how-it-works"
import { CloseSection } from "@/components/home/close-section"
import { JsonLd } from "@/components/json-ld"
import { pageMetadata } from "@/lib/seo"
import { SITE_URL, SUPPORT_EMAIL } from "@/lib/site"
import { SIGNUP_CREDITS } from "@app/shared/credits"

const DESCRIPTION = `Describe an app and Tendril builds it in React Native. Run it on your phone by QR code, export the code or make an Android APK. ${SIGNUP_CREDITS} free credits to start.`

export const metadata = pageMetadata({
  title: "Tendril: AI mobile app builder for Android and iPhone",
  description: DESCRIPTION,
  path: "/",
})

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: "Tendril", url: SITE_URL, logo: `${SITE_URL}/apple-icon.png`, email: SUPPORT_EMAIL },
    { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: "Tendril", url: SITE_URL, publisher: { "@id": `${SITE_URL}/#organization` } },
    {
      "@type": "WebApplication",
      name: "Tendril",
      url: SITE_URL,
      description: DESCRIPTION,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web",
      offers: { "@type": "Offer", price: 0, priceCurrency: "INR" },
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
  ],
}

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <JsonLd data={STRUCTURED_DATA} />
      <SiteHeader />

      <main className="flex-1">
        <section id="top" className="relative overflow-hidden px-6 pt-12 sm:pt-20 lg:px-10">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(70%_50%_at_50%_0%,color-mix(in_oklch,var(--action),transparent_86%),transparent_70%)]"
          />

          <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
            <h1 className="text-[2.75rem] leading-[1.02] font-medium tracking-[-0.035em] text-balance sm:text-7xl">
              Tendril turns a prompt into a phone app
            </h1>
            <p className="enter mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground sm:text-xl" style={{ "--i": 1 } as React.CSSProperties}>
              An agent designs, writes and bundles a real Expo app. Scan a QR code and it runs on your phone.
            </p>
            <div className="enter relative isolate mt-8 w-full max-w-3xl sm:mt-10" style={{ "--i": 2 } as React.CSSProperties}>
              <div
                aria-hidden
                className="glow pointer-events-none absolute -inset-x-[18%] -inset-y-[70%] -z-10 bg-[radial-gradient(closest-side,color-mix(in_oklch,var(--action),transparent_55%),color-mix(in_oklch,var(--action),transparent_85%)_55%,transparent)] blur-2xl"
              />
              <PromptBox />
            </div>
          </div>

          <div className="enter mx-auto mt-10 max-w-7xl sm:mt-16" style={{ "--i": 4 } as React.CSSProperties}>
            <AppFramePreview />
          </div>
        </section>

        <HowItWorks />
        <div className="pt-16 sm:pt-24">
          <AppGallery />
        </div>

        <CloseSection />
      </main>

      <SiteFooter />
    </div>
  )
}
