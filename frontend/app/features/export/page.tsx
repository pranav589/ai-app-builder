import Link from "next/link"

import { ContentPage } from "@/components/home/content-page"
import { pageMetadata } from "@/lib/seo"

export const metadata = pageMetadata({
  title: "AI app builder with source code export",
  description: "Download your Tendril app as a complete Expo project or push it to GitHub. The code is yours and keeps working if you stop using Tendril.",
  path: "/features/export",
})

export default function ExportPage() {
  return (
    <ContentPage
      title="Export the full source code of your app"
      lead="You own the apps you build with Tendril. Download the whole project as a ZIP or push it to your GitHub repository, and keep working on it with or without Tendril."
    >
      <h2>Download as a ZIP</h2>
      <p>The ZIP is a complete Expo project with a README. Unzip it and run:</p>
      <p><code>npm install && npx expo start</code></p>
      <p>If your app has a connected backend, the export also includes its server code and an example settings file.</p>

      <h2>Push to GitHub, and pull back</h2>
      <ul>
        <li>Push to a new or existing repository, on the branch you choose.</li>
        <li>Edit the code in your own editor, then pull those changes into Tendril. They are checked before they are saved as a new version.</li>
        <li>If the repository changed since your last push, Tendril stops and asks before overwriting anything.</li>
      </ul>

      <h2>What happens if you leave</h2>
      <p>Your exported code stays yours, and Tendril keeps no claim on it. Any React Native developer can open it and carry on.</p>
      <p>Read more about <Link href="/features/react-native">the React Native code Tendril writes</Link>.</p>
    </ContentPage>
  )
}
