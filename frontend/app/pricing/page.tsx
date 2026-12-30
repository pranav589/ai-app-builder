import Link from "next/link"
import { CREDIT_PACKS, PHOTO_CREDITS, SIGNUP_CREDITS, estimateBuildCredits } from "@app/shared/credits"

import { ContentPage } from "@/components/home/content-page"
import { pageMetadata } from "@/lib/seo"

export const metadata = pageMetadata({
  title: "Pricing in rupees",
  description: `What it costs to build a mobile app with Tendril: ${SIGNUP_CREDITS} free credits to start, then packs from ₹${CREDIT_PACKS[0].rupees}. No subscription, and credits don't expire.`,
  path: "/pricing",
})

const EXAMPLE_SCREENS = [3, 5, 8]

export default function PricingPage() {
  return (
    <ContentPage
      title="Tendril pricing"
      lead={`Every new account starts with ${SIGNUP_CREDITS} free credits. After that you buy credits in packs from ₹${CREDIT_PACKS[0].rupees}. There is no subscription, and credits don't expire.`}
    >
      <h2>Credit packs</h2>
      <table className="w-full">
        <thead>
          <tr><th scope="col">Price</th><th scope="col">Credits</th></tr>
        </thead>
        <tbody>
          {CREDIT_PACKS.map((p) => (
            <tr key={p.id}><td>₹{p.rupees}</td><td>{p.credits}</td></tr>
          ))}
        </tbody>
      </table>
      <p>Payments go through Razorpay, in Indian rupees.</p>

      <h2>What an app costs to build</h2>
      <p>The price depends on how many screens the app has. You see an estimate before you approve a build. These are typical ranges:</p>
      <table className="w-full">
        <thead>
          <tr><th scope="col">App size</th><th scope="col">Estimated credits</th></tr>
        </thead>
        <tbody>
          {EXAMPLE_SCREENS.map((n) => {
            const { low, high } = estimateBuildCredits(n)
            return <tr key={n}><td>{n} screens</td><td>{low} to {high}</td></tr>
          })}
        </tbody>
      </table>
      <p>Planning chats and later edits use credits too. An AI-generated photo costs {PHOTO_CREDITS} credit.</p>

      <h2>What you are not charged for</h2>
      <ul>
        <li>Runs that fail.</li>
        <li>Repair attempts, when Tendril fixes its own mistakes.</li>
        <li>Exporting your code as a ZIP or to GitHub.</li>
      </ul>

      <h2>Costs outside Tendril</h2>
      <p>Android and iPhone builds run on your own GitHub and Expo accounts, within the limits of the plans you have there. Google and Apple charge their own developer account fees if you publish to their stores.</p>
      <p>Comparing with hiring someone? See <Link href="/guides/app-cost-in-india">what it costs to make an app in India</Link>.</p>
      <p>See the <Link href="/refund">Refund Policy</Link> for payment problems.</p>
    </ContentPage>
  )
}
