import Link from "next/link"
import { CREDIT_PACKS, SIGNUP_CREDITS, estimateBuildCredits } from "@app/shared/credits"

import { GuidePage } from "@/components/home/guide-page"
import { pageMetadata } from "@/lib/seo"

const PAGE = {
  title: "What it costs to make an app in India",
  description: "App development cost in India in 2026: what three agencies publish, the yearly and store fees people miss, and what a small app costs with an AI builder.",
  path: "/guides/app-cost-in-india",
}

export const metadata = pageMetadata(PAGE)

const EXAMPLE_SCREENS = [3, 5, 8]
// The smallest pack has no bonus credits, so this is the most a credit can cost.
const RUPEES_PER_CREDIT = CREDIT_PACKS[0].rupees / CREDIT_PACKS[0].credits

export default function AppCostGuide() {
  return (
    <GuidePage
      {...PAGE}
      published="2026-12-30"
      lead="A basic app from an Indian agency costs from about ₹1.5 lakh to ₹19 lakh, going by the prices three of them publish. A complex one can pass ₹1 crore. If the app is small and you can describe it clearly, an AI app builder can make a first version for under ₹100. We make one of those builders, Tendril, so this guide also says when you should hire people instead."
    >
      <h2>What agencies charge</h2>
      <p>These are the ranges three Indian agencies list on their own websites, read on 30 December 2026.</p>
      <table className="w-full">
        <thead>
          <tr><th scope="col">Agency</th><th scope="col">Basic</th><th scope="col">Medium</th><th scope="col">Complex</th></tr>
        </thead>
        <tbody>
          <tr>
            <td><a href="https://www.promaticsindia.com/blog/mobile-app-development-cost-in-india">Promatics</a></td>
            <td>₹1.5 to 4 lakh</td><td>₹4 to 12 lakh</td><td>₹12 to 30 lakh or more</td>
          </tr>
          <tr>
            <td><a href="https://digittrix.com/blogs/business-mobile-app-development-cost-india-complete-guide">Digittrix</a></td>
            <td>₹6 to 12 lakh</td><td>₹12 to 30 lakh</td><td>₹30 to 90 lakh or more</td>
          </tr>
          <tr>
            <td><a href="https://solguruz.com/blog/app-development-cost-in-india/">SolGuruz</a></td>
            <td>₹7.6 to 19 lakh</td><td>₹19 to 57 lakh</td><td>₹57 lakh to ₹1.43 crore or more</td>
          </tr>
        </tbody>
      </table>
      <p>One agency&apos;s &quot;medium&quot; is another&apos;s &quot;basic&quot;, so the label tells you little. Compare quotes on the same written list of screens and features. These are also published prices from companies that want your business, not a survey of what clients paid.</p>

      <h2>What makes an app cost more</h2>
      <ul>
        <li><strong>Accounts and shared data.</strong> An expense tracker for one person can keep everything on the phone. A tuition app where teachers, students and parents see different things needs sign-in, a database and rules about who can see what.</li>
        <li><strong>Payments.</strong> Taking money means a payment gateway, refunds, failed payments and records you can trust.</li>
        <li><strong>An admin side.</strong> Someone has to add products, approve bookings or answer complaints. That is often a second app or a website.</li>
        <li><strong>Android and iPhone.</strong> Two separate native apps cost more than one shared codebase in React Native or Flutter.</li>
        <li><strong>Live features.</strong> Chat, maps with moving vehicles and video take more time to build and to test.</li>
      </ul>

      <h2>Costs that come after the app is built</h2>
      <table className="w-full">
        <thead>
          <tr><th scope="col">Cost</th><th scope="col">Amount</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Google Play developer account</td>
            <td><a href="https://support.google.com/googleplay/android-developer/answer/6112435">US$25, once</a></td>
          </tr>
          <tr>
            <td>Apple Developer Program, for iPhone</td>
            <td><a href="https://developer.apple.com/support/enrollment/">US$99 a year</a></td>
          </tr>
          <tr>
            <td>Database and sign-in, with Supabase as the example</td>
            <td><a href="https://supabase.com/pricing">Free to start, then from US$25 a month</a>. Free projects pause after a week without use</td>
          </tr>
          <tr>
            <td>Online payments, with Razorpay as the example</td>
            <td><a href="https://razorpay.com/pricing/">2% of each payment, plus 18% GST on that fee</a></td>
          </tr>
          <tr>
            <td>Maintenance of an agency-built app</td>
            <td>15% to 25% of the build price a year, <a href="https://solguruz.com/blog/app-development-cost-in-india/">according to SolGuruz</a></td>
          </tr>
        </tbody>
      </table>
      <p>On a ₹10 lakh app, that maintenance rate is ₹1.5 lakh to ₹2.5 lakh every year. Phones and store rules change, so an app nobody maintains slowly stops working.</p>

      <h2>What it costs with an AI app builder</h2>
      <p>With Tendril you pay in credits. A credit costs ₹{RUPEES_PER_CREDIT} in the smallest pack and less in the bigger ones, and a new account starts with {SIGNUP_CREDITS} free. These are our estimates for a first build:</p>
      <table className="w-full">
        <thead>
          <tr><th scope="col">App size</th><th scope="col">Credits</th><th scope="col">High end, in rupees</th></tr>
        </thead>
        <tbody>
          {EXAMPLE_SCREENS.map((n) => {
            const { low, high } = estimateBuildCredits(n)
            return <tr key={n}><td>{n} screens</td><td>{low} to {high}</td><td>₹{high * RUPEES_PER_CREDIT}</td></tr>
          })}
        </tbody>
      </table>
      <p>We set that estimate from 26 real builds, and 25 of them fell inside it. Planning, AI photos and later changes are extra. One real example, a two-screen plant care app, took 23 credits with all of those included. <Link href="/guides/make-android-app-with-ai">See how it was made, step by step</Link>.</p>
      <p>The low price leaves out your own time. You write the description, test every screen and decide what to fix. Nobody designs your brand, checks the app with your customers or answers the phone when something breaks. The store, database and payment costs above still apply.</p>

      <h2>Which one should you choose?</h2>
      <ul>
        <li><strong>Use an AI builder</strong> to test an idea, to make a small tool for your shop, class or society, or to show an agency exactly what you mean.</li>
        <li><strong>Hire a freelancer</strong> when the app is small but needs something an AI builder can&apos;t do, and you can manage the work yourself.</li>
        <li><strong>Hire an agency</strong> when the app handles money, health information or many people&apos;s private data, or when your business stops if the app does.</li>
      </ul>
      <p>You can also combine them. Build a first version, let real people use it, then <Link href="/features/export">give the source code to a developer</Link> with a list of what has to change. Ask first whether they will work from it, because some prefer to start again.</p>

      <h2>What to ask before you accept a quote</h2>
      <ol>
        <li>Which screens and features are included, in writing?</li>
        <li>Is it Android only, or iPhone too?</li>
        <li>Is GST included? Published prices often leave it out.</li>
        <li>Who owns the source code, and when do I get it?</li>
        <li>Will the Play Store account be in my name?</li>
        <li>How long are bugs fixed for free, and what does support cost after that?</li>
        <li>What does each change cost once work has started?</li>
      </ol>
      <p>If you want to try the cheap route first, see <Link href="/pricing">Tendril&apos;s prices</Link>.</p>
    </GuidePage>
  )
}
