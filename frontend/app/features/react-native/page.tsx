import Link from "next/link"

import { ContentPage } from "@/components/home/content-page"
import { pageMetadata } from "@/lib/seo"

export const metadata = pageMetadata({
  title: "AI React Native and Expo app builder",
  description: "Describe an app and Tendril writes it in React Native with Expo and TypeScript. Test it on your own phone by QR code and export the full source.",
  path: "/features/react-native",
})

export default function ReactNativePage() {
  return (
    <ContentPage
      title="An AI app builder that writes React Native"
      lead="Tendril turns a description into a React Native app built with Expo and TypeScript. The result is a normal Expo project that you can run on your phone, edit and take with you."
    >
      <h2>What you get</h2>
      <ul>
        <li><strong>Native components.</strong> Screens are React Native views, not a website inside an app shell.</li>
        <li><strong>File-based navigation</strong> with Expo Router, including tabs and stacks.</li>
        <li><strong>TypeScript source</strong> you can read in the Code tab, screen by screen.</li>
        <li><strong>Version history,</strong> so any change can be undone.</li>
      </ul>

      <h2>How a build works</h2>
      <ol>
        <li>You describe the app. Tendril proposes a plan with its screens and a cost estimate.</li>
        <li>You approve the plan, and Tendril designs the screens and writes the code.</li>
        <li>Each change is type-checked and test-rendered before it reaches your app. If a check fails, Tendril tries to repair it, and repairs are free.</li>
        <li>You ask for changes in chat, or tap something on a screen to edit it.</li>
      </ol>

      <h2>Test it on a real phone</h2>
      <p>Scan the QR code to open the app on your phone. Most apps run in Expo Go. On Android, an app that needs more than Expo Go supports opens in the Tendril preview app instead. Your edits show up on the phone too.</p>

      <h2>What to know first</h2>
      <p>Tendril is in beta, and AI-written code can contain mistakes that automatic checks miss. Try the important flows yourself before you release an app.</p>
      <p>Next: <Link href="/features/export">export the source code</Link> or <Link href="/features/apk">build an Android APK</Link>.</p>
    </ContentPage>
  )
}
