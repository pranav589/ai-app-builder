import Link from "next/link"

import { ContentPage } from "@/components/home/content-page"
import { pageMetadata } from "@/lib/seo"
import { OPERATOR, SUPPORT_EMAIL } from "@/lib/site"

export const metadata = pageMetadata({
  title: "About",
  description: `Tendril is an AI mobile app builder run by ${OPERATOR} in India. What it does, what it doesn't do yet, and how to get in touch.`,
  path: "/about",
})

export default function AboutPage() {
  return (
    <ContentPage
      title="About Tendril"
      lead={`Tendril is an AI mobile app builder. You describe an app, and it writes a real React Native project you can run on your phone and keep. It is built and run by ${OPERATOR} in India.`}
    >
      <h2>Where it stands</h2>
      <p>Tendril is in beta. You can build and edit apps, preview them on a phone, export the code and make Android builds. Sending an app to the Play Store or App Store is still something you do yourself.</p>

      <h2>What Tendril is not</h2>
      <p>Several unrelated companies use the name Tendril. This one is the mobile app builder at tendril.co.in.</p>

      <h2>Get in touch</h2>
      <p>For help, bugs or questions, write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      <p>New here? See <Link href="/features/react-native">how Tendril builds an app</Link>.</p>
    </ContentPage>
  )
}
