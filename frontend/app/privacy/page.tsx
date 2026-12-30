import { LegalPage } from "@/components/home/legal-page"
import { pageMetadata } from "@/lib/seo"
import { OPERATOR, SUPPORT_EMAIL } from "@/lib/site"

export const metadata = pageMetadata({ title: "Privacy Policy", description: "What Tendril collects, why, and who else processes it.", path: "/privacy" })

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>Tendril is operated by {OPERATOR} in India. This page says what we collect, why, and who else sees it.</p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account:</strong> your name and email from Google or GitHub when you sign in. We never see your Google or GitHub password.</li>
        <li><strong>Your projects:</strong> the prompts and chat messages you write, the apps and source code generated, images you upload, and version history.</li>
        <li><strong>Usage and billing:</strong> how many credits each run used, your credit history, and the model calls behind each run.</li>
        <li><strong>Payments:</strong> Razorpay handles payment. We receive an order and payment id and the amount, never your card, UPI or bank details.</li>
        <li><strong>Connections you choose to make:</strong> a GitHub or Expo account linked for export, builds and publishing, and a backend project if you use Connect Backend.</li>
        <li><strong>Technical data:</strong> a session cookie that keeps you signed in, the IP address of requests (used to limit abuse, such as many sign-ups from one network), and error reports.</li>
        <li><strong>Page visits:</strong> on our public pages, which page was viewed, the site you came from, and your country, browser and device type. We use Vercel Web Analytics, which counts visits without cookies.</li>
      </ul>

      <h2>How we use it</h2>
      <p>To run the service: sign you in, generate and preview your apps, count and charge credits, take payments, prevent abuse, fix errors and answer support. We don&apos;t sell your data and don&apos;t show ads.</p>

      <h2>Who else processes it</h2>
      <ul>
        <li>AI model providers, which receive your prompts and your project&apos;s code to generate results.</li>
        <li>Supabase (our database and sign-in), Vercel (hosting and visit counts), our server host, Razorpay (payments), GitHub and Expo (only if you connect them), ImageKit (images), and Sentry (error reports from our server).</li>
      </ul>
      <p>These providers process data on our behalf and under their own terms. They may store it outside India.</p>

      <h2>Apps you build</h2>
      <p>Apps you generate may collect data from <em>their</em> users if you add accounts or a backend. You are responsible for telling those users what you collect. Tendril does not publish store privacy policies for you.</p>

      <h2>How long we keep it</h2>
      <p>We keep your data while your account exists. Billing records can be kept longer where we need them for accounts or the law. When you delete a project it is removed from your account.</p>

      <h2>Your choices</h2>
      <p>You can export your code at any time. To see, correct or delete your account and data, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from your account address and we will act on it within a reasonable time.</p>

      <h2>Cookies</h2>
      <p>We use one essential cookie to keep you signed in. We don&apos;t use advertising or tracking cookies.</p>

      <h2>Changes and contact</h2>
      <p>If this policy changes we update the date above. Questions: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
    </LegalPage>
  )
}
