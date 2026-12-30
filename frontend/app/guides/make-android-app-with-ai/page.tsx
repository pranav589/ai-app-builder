import Image from "next/image"
import Link from "next/link"
import { PHOTO_CREDITS, SIGNUP_CREDITS, estimateBuildCredits } from "@app/shared/credits"

import { ContentPage } from "@/components/home/content-page"
import { JsonLd } from "@/components/json-ld"
import { pageMetadata } from "@/lib/seo"
import { OPERATOR, SITE_URL } from "@/lib/site"

const PATH = "/guides/make-android-app-with-ai"
const TITLE = "How to make an Android app with AI, from prompt to APK"
const DESCRIPTION = "Make an Android app with AI without Android Studio: write the prompt, test on your phone, build the APK. With a real two-screen example and what it cost."
const PUBLISHED = "2026-12-30"

export const metadata = pageMetadata({ title: TITLE, description: DESCRIPTION, path: PATH })

const ARTICLE = {
  "@context": "https://schema.org",
  "@type": "Article",
  headline: TITLE,
  description: DESCRIPTION,
  datePublished: PUBLISHED,
  dateModified: PUBLISHED,
  mainEntityOfPage: `${SITE_URL}${PATH}`,
  image: `${SITE_URL}/opengraph-image`,
  author: { "@type": "Person", name: OPERATOR, url: `${SITE_URL}/about` },
  publisher: { "@type": "Organization", name: "Tendril", url: SITE_URL },
}

export default function MakeAndroidAppGuide() {
  const { low, high } = estimateBuildCredits(2)
  return (
    <ContentPage
      title={TITLE}
      lead="Describe the app in a few plain sentences, let an AI app builder write it, try it on your own phone, then build an APK file you can install and share. You don't need to code or install Android Studio. This guide uses Tendril, which we make, and a real app built with it."
      byline={
        <>
          By {OPERATOR}, who builds Tendril. Updated <time dateTime={PUBLISHED}>30 December 2026</time>.
        </>
      }
    >
      <JsonLd data={ARTICLE} />

      <h2>What you need</h2>
      <ul>
        <li>An idea you can explain in three or four sentences.</li>
        <li>An Android phone to test on.</li>
        <li>A Tendril account. New accounts get {SIGNUP_CREDITS} free credits.</li>
        <li>A GitHub account and an Expo account, but only when you are ready to build the APK. Both have free plans.</li>
      </ul>

      <h2>1. Write a prompt that says what each screen does</h2>
      <p>Name the screens and say what is on each one. This is the prompt behind the example in this guide, a plant care app called Sprout Log:</p>
      <blockquote className="border-l-2 border-border pl-5 text-foreground">
        A small plant care app with two screens: a list of my plants, each with a photo, and an add plant form with a daily watering reminder time. Use at most 2 screens.
      </blockquote>
      <p>It is short, but it names both screens, says what each plant has, and sets a limit. &quot;Use at most 2 screens&quot; keeps the cost down. If people need accounts or have to see each other&apos;s data, say so at the start, because that changes how the app is built.</p>

      <h2>2. Read the plan before you approve it</h2>
      <p>Tendril answers with a plan: the screens, what is on each one, and the assumptions it made. For this app it said that reminders would run on the phone, with no account or server, and that a plant without a photo would show a leaf instead. Correcting a wrong assumption here takes one message. Correcting it after the build means changing finished screens.</p>
      <p>You also see a cost estimate. For two screens it is usually {low} to {high} credits.</p>

      <h2>3. Try it, then ask for changes</h2>
      <figure className="py-4">
        <Image
          src="/guides/sprout-log-my-plants.webp"
          alt="The finished app's first screen: a list titled My Plants, with a large photo of each plant, its watering time and an Add plant button"
          width={366}
          height={798}
          className="mx-auto h-auto w-[260px] rounded-[28px] border border-border"
        />
      </figure>
      <p>Go through the app as a user would: add something, delete something, close the app and come back.</p>
      <p>Then ask for changes, and describe what should happen, not only what should be written. In the example, the request was to show a small &quot;Last watered: today&quot; line on each plant. Tendril added exactly that, and said it was fixed text because the app doesn&apos;t track watering yet. A better request would be: &quot;Add a Watered button to each plant, and show the date it was last tapped.&quot;</p>
      <p>Ask for one change at a time and name the screen. Every change is saved as a version, so you can go back if you don&apos;t like the result.</p>

      <h2>4. Open it on your phone</h2>
      <p>Choose Open on your phone and scan the QR code. Most apps run in Expo Go, a free app from the Play Store. An app that needs more than Expo Go supports opens in the Tendril preview app instead.</p>
      <p>Do this before you build an APK. The keyboard, the camera and small text all behave differently on a real phone, and a change is much quicker to try here than in a new build.</p>

      <h2>5. Build the APK</h2>
      <ol>
        <li>Connect GitHub and push the project to a repository.</li>
        <li>Create an access token in your Expo account settings and paste it into Tendril.</li>
        <li>Open Publish, choose Android, then the APK format, and enter a version such as 1.0.0.</li>
        <li>Start the build. It runs on your own GitHub and Expo accounts, so how long it takes depends on Expo&apos;s queue and your plan.</li>
        <li>Download the APK when it is ready. Expo keeps build files for about 30 days, so save a copy.</li>
      </ol>

      <h2>6. Install and share it</h2>
      <p>Send the APK file to the phone and open it. Android asks you to allow installs from the app you opened it with, such as Files or Chrome. That is normal for an app from outside the Play Store. Only install APK files from people you trust, and expect others to be just as careful with yours.</p>
      <p>Google is introducing <a href="https://developer.android.com/developer-verification">developer verification</a> for Android apps, country by country. Check its current rules before you share an APK widely.</p>

      <h2>What the example cost</h2>
      <table className="w-full">
        <thead>
          <tr><th scope="col">Step</th><th scope="col">Credits</th></tr>
        </thead>
        <tbody>
          <tr><td>Planning</td><td>3</td></tr>
          <tr><td>Six AI photos for the sample plants, {PHOTO_CREDITS} credit each</td><td>6</td></tr>
          <tr><td>Building two screens</td><td>12</td></tr>
          <tr><td>One later change</td><td>2</td></tr>
          <tr><td><strong>Total</strong></td><td><strong>23</strong></td></tr>
        </tbody>
      </table>
      <p>That fits inside the {SIGNUP_CREDITS} free credits. The build finished about four minutes after the plan was ready. This is one small app built on 25 December 2026; more screens, sign-in or a database cost more. <Link href="/pricing">See typical costs</Link>.</p>

      <h2>Getting it on Google Play</h2>
      <p>Google Play takes a different file, an AAB, which you can build the same way. You upload it yourself with your own Google Play developer account. If yours is a personal account created after 13 November 2023, Google asks for <a href="https://support.google.com/googleplay/android-developer/answer/14151465">a closed test with at least 12 testers for 14 days in a row</a> before you can publish to everyone. Plan for that time.</p>

      <h2>When AI is the wrong choice</h2>
      <p>AI-written code can have mistakes that automatic checks miss. For an app that handles money, health information or other people&apos;s private data, have a developer review it before release. Tendril is in beta, and you can <Link href="/features/export">export the full source</Link> to give them.</p>
    </ContentPage>
  )
}
