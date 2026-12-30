import Link from "next/link"

import { ContentPage } from "@/components/home/content-page"
import { pageMetadata } from "@/lib/seo"

export const metadata = pageMetadata({
  title: "Make an Android APK with AI",
  description: "Go from a prompt to an installable Android APK or a Play Store AAB. What you need, the steps, and what Tendril does and doesn't do.",
  path: "/features/apk",
})

export default function ApkPage() {
  return (
    <ContentPage
      title="Make an Android APK from a prompt"
      lead="Describe an app, test it on your phone, then build an APK you can install and share. You need a free Tendril account, a GitHub account and an Expo account. You don't need Android Studio."
    >
      <h2>From prompt to APK</h2>
      <ol>
        <li>Describe the app and approve the plan.</li>
        <li>Scan the QR code and try the app on your phone. Ask for changes until it is right.</li>
        <li>Push the project to a GitHub repository from Tendril.</li>
        <li>Connect your Expo account with an access token.</li>
        <li>Open Publish, choose Android and APK, and start the build.</li>
        <li>Download the APK when the build is ready and install it on an Android phone.</li>
      </ol>

      <h2>Why it uses your GitHub and Expo accounts</h2>
      <p>GitHub Actions starts the build and Expo&apos;s build service makes the file. Both run under your accounts, so the project and its builds belong to you. Expo keeps build files for about 30 days, so download the ones you need.</p>

      <h2>APK or AAB?</h2>
      <ul>
        <li><strong>APK</strong> installs directly on a phone. Use it for testing and for sharing with people you know.</li>
        <li><strong>AAB</strong> is the format Google Play asks for when you publish a new app. Tendril can build that too.</li>
      </ul>

      <h2>Publishing to Google Play</h2>
      <p>Tendril builds the file. You upload it to the Play Console yourself, with your own Google Play developer account, store listing and privacy policy. Google reviews every app and decides whether to accept it.</p>

      <h2>What about iPhone?</h2>
      <p>The same project can be built for iOS. That needs a paid Apple Developer account and signing credentials set up in Expo.</p>
      <p>See <Link href="/guides/make-android-app-with-ai">a full example from prompt to APK</Link>, or <Link href="/pricing">what a build costs</Link>.</p>
    </ContentPage>
  )
}
