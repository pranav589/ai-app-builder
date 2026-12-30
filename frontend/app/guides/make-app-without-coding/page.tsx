import Link from "next/link"
import { CREDIT_PACKS, SIGNUP_CREDITS } from "@app/shared/credits"

import { GuidePage } from "@/components/home/guide-page"
import { pageMetadata } from "@/lib/seo"

const PAGE = {
  title: "How to make an app without coding",
  description: "How to make an app without coding: pick between AI builders, drag-and-drop tools and templates, plan the first version, test it and put it on phones.",
  path: "/guides/make-app-without-coding",
}

export const metadata = pageMetadata(PAGE)

export default function MakeAppWithoutCodingGuide() {
  return (
    <GuidePage
      {...PAGE}
      published="2026-12-30"
      lead="You can make an app without coding in three ways: describe it to an AI builder, put it together in a drag-and-drop tool, or copy a template and change it. The tool matters less than starting small. Decide on one job the app must do, make only the screens for that job, and let five people try it before you add more. We make Tendril, an AI builder, and this guide also covers tools we don't make."
    >
      <h2>1. Decide on the one job</h2>
      <p>Finish this sentence before you open any tool: &quot;This app lets <em>who</em> do <em>what</em>, so they no longer have to <em>what they do now</em>.&quot; For a tuition class it could be: &quot;This app lets parents see today&apos;s homework, so they no longer have to scroll through a WhatsApp group.&quot;</p>
      <p>Then list the screens for that job only. Homework needs a list of days and a page for one day. Fees, attendance and chat can wait for a second version. Most first apps need two to five screens.</p>

      <h2>2. Ask where the information lives</h2>
      <p>This question decides how hard your app is, whichever tool you choose.</p>
      <ul>
        <li><strong>Only on one phone.</strong> A habit tracker, an expense log or a recipe book. This is the easiest kind, with no accounts and nothing to run each month. If the phone is lost, so is the data, unless the app backs it up.</li>
        <li><strong>Shared between people.</strong> Bookings, orders, homework or complaints. The app needs sign-in, an online database and rules about who can see what. Expect more testing and, as it grows, a monthly bill.</li>
      </ul>
      <p>If you are new to this, make a one-phone app first, even as practice.</p>

      <h2>3. Choose how to make it</h2>
      <h3 className="pt-4 text-lg font-medium text-foreground">Describe it to an AI builder</h3>
      <p>You write what you want in plain words and get a working app to correct by chatting. It is the fastest way to a first version. The AI can misunderstand you, so you have to check its work, and vague requests give vague apps.</p>
      <h3 className="pt-4 text-lg font-medium text-foreground">Build it by drag and drop</h3>
      <p>You place buttons, lists and forms on each screen and set what they do. You control every detail. You also learn the tool, which takes days or weeks, and the logic behind the screens is still yours to work out.</p>
      <h3 className="pt-4 text-lg font-medium text-foreground">Start from a template</h3>
      <p>You copy a finished app and change the words, pictures and colours. It works well when a template is already close to your idea. When it isn&apos;t, removing what you don&apos;t need can take longer than starting fresh.</p>

      <h2>Five tools compared</h2>
      <p>Prices are from each company&apos;s own page on 30 December 2026.</p>
      <table className="w-full">
        <thead>
          <tr><th scope="col">Tool</th><th scope="col">How you build</th><th scope="col">Price</th></tr>
        </thead>
        <tbody>
          <tr>
            <td><Link href="/">Tendril</Link> (ours)</td>
            <td>Describe it to AI, or copy a template</td>
            <td>{SIGNUP_CREDITS} free credits, then <Link href="/pricing">packs from ₹{CREDIT_PACKS[0].rupees}</Link> with no subscription</td>
          </tr>
          <tr>
            <td><a href="https://www.flutterflow.io/pricing">FlutterFlow</a></td>
            <td>Visual builder with AI help</td>
            <td>Free to try. APK download and store release need a paid plan, from US$39 a month</td>
          </tr>
          <tr>
            <td><a href="https://www.adalo.com/pricing">Adalo</a></td>
            <td>Visual builder with AI prompts</td>
            <td>Free for test apps. Publishing starts at US$65 a month</td>
          </tr>
          <tr>
            <td><a href="https://about.appsheet.com/pricing/">Google AppSheet</a></td>
            <td>Starts from your spreadsheet or files</td>
            <td>Free to test with up to 10 users, then from US$5 per user a month</td>
          </tr>
          <tr>
            <td><a href="https://appinventor.mit.edu/about-us">MIT App Inventor</a></td>
            <td>Visual programming, made for learners</td>
            <td>Free</td>
          </tr>
        </tbody>
      </table>
      <p>A rough guide: AppSheet if your team already works from a spreadsheet, App Inventor for a student who wants to learn how apps work, and FlutterFlow or Adalo if you want to place every item yourself. Choose Tendril if you want to describe the app, pay in rupees and <Link href="/features/export">keep the source code</Link>. Tendril is in beta, so for an app your business depends on today, an older tool may be the safer choice.</p>

      <h2>4. Write down what you want</h2>
      <p>This helps with every method, and with an AI builder it is most of the work. Copy this and fill in the brackets:</p>
      <blockquote className="border-l-2 border-border pl-5 text-foreground">
        An app for [who] to [the one job]. Screens: [name], which shows [what is on it] and lets them [action]. [Repeat for each screen.] The information is [kept on the phone / shared between these people]. Use at most [number] screens. Leave out [what can wait].
      </blockquote>
      <p>For a finished example, read <Link href="/guides/make-android-app-with-ai">how a two-screen plant care app was made</Link>, with its prompt, its plan and what it cost.</p>

      <h2>5. Test it the way people will use it</h2>
      <ul>
        <li>Use a real phone, not only the preview in your browser.</li>
        <li>Leave a field empty, type a very long name, and tap a button twice.</li>
        <li>Close the app, open it again and check that your data is still there.</li>
        <li>Turn off the internet and see what the app says.</li>
        <li>If people sign in, use two accounts and make sure neither can see what belongs to the other.</li>
      </ul>
      <p>Then hand the phone to someone who has never seen the app, give them one task and say nothing. Where they stop is what to fix first.</p>

      <h2>6. Put it on other people&apos;s phones</h2>
      <p>On Android you can send an <Link href="/features/apk">APK file</Link> to a few people directly. To reach everyone, publish on Google Play. That needs a developer account, which has <a href="https://support.google.com/googleplay/android-developer/answer/6112435">a one-time fee of US$25</a>, and new personal accounts must first run <a href="https://support.google.com/googleplay/android-developer/answer/14151465">a closed test with at least 12 testers for 14 days</a>. An iPhone app needs Apple&apos;s developer program, at <a href="https://developer.apple.com/support/enrollment/">US$99 a year</a>.</p>
      <p>Some tools send the app to the stores for you. With Tendril you build the file and upload it yourself.</p>

      <h2>When you will still need a developer</h2>
      <p>Get one involved if the app takes payments, holds health records or other private information, has to work with a system your business already runs, or must handle many people at once. A working first version still helps, because it shows them what you mean. <Link href="/guides/app-cost-in-india">See what hiring one costs in India</Link>.</p>

      <h2>If you want to try it now</h2>
      <p>Open <Link href="/p/template-roast">Roast, an order-ahead app for a coffee shop</Link>, and use it in your browser. You can copy it and change it by saying what you want, or <Link href="/templates">look at the other templates</Link>.</p>
    </GuidePage>
  )
}
