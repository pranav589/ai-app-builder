import Link from "next/link"
import { CREDIT_PACKS, SIGNUP_CREDITS } from "@app/shared/credits"

import { ContentPage } from "@/components/home/content-page"
import { pageMetadata } from "@/lib/seo"

export const metadata = pageMetadata({
  title: "AI app builder made in India",
  description: `Make a mobile app without coding and pay in rupees. Tendril starts with ${SIGNUP_CREDITS} free credits, then packs from ₹${CREDIT_PACKS[0].rupees}, with no dollar subscription.`,
  path: "/india",
})

export default function IndiaPage() {
  return (
    <ContentPage
      title="An AI app builder made in India"
      lead={`Tendril helps you make a mobile app without coding, and you pay in rupees. Start with ${SIGNUP_CREDITS} free credits, then top up from ₹${CREDIT_PACKS[0].rupees} when you need more.`}
    >
      <h2>Pay in rupees, only when you build</h2>
      <p>There is no monthly plan and no dollar card charge. You buy credits through Razorpay, and they don&apos;t expire. See <Link href="/pricing">all prices and typical build costs</Link>.</p>

      <h2>Built for testing on the phone you have</h2>
      <p>Scan a QR code and your app opens on your own phone while you work on it. When it is ready, you can <Link href="/features/apk">build an Android APK</Link> and send it to customers, friends or teammates to try.</p>

      <h2>Ideas to start with</h2>
      <ul>
        <li>An order-ahead app for a cafe or sweet shop</li>
        <li>Class timings and attendance for a tuition centre</li>
        <li>A notice board and complaints list for a housing society</li>
        <li>A daily expense tracker in rupees</li>
      </ul>
      <p>You can also <Link href="/templates">start from a ready template</Link> and change it. New to this? Read <Link href="/guides/make-app-without-coding">how to make an app without coding</Link>.</p>

      <h2>Who is behind it</h2>
      <p>Tendril is built and run from India. <Link href="/about">Read about who makes it</Link>.</p>
    </ContentPage>
  )
}
