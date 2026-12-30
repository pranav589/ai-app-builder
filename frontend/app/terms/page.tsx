import { LegalPage } from "@/components/home/legal-page"
import { pageMetadata } from "@/lib/seo"
import { OPERATOR, SUPPORT_EMAIL } from "@/lib/site"

export const metadata = pageMetadata({ title: "Terms of Service", description: "The terms for using Tendril: accounts, credits, and who owns the apps you build.", path: "/terms" })

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <p>Tendril is operated by {OPERATOR} in India. By creating an account or using Tendril you agree to these terms. If you don&apos;t agree, please don&apos;t use it.</p>

      <h2>What Tendril does</h2>
      <p>Tendril uses AI to design and write mobile app source code from your descriptions, lets you preview it on your phone, and helps you export or publish it. Tendril is in beta: features can change, and the service may be interrupted for maintenance.</p>

      <h2>Your account</h2>
      <p>You sign in with a Google or GitHub account. You are responsible for what happens under your account. Please give accurate information and don&apos;t create several accounts to collect free credits; we may limit or close accounts that do.</p>

      <h2>Credits and payments</h2>
      <ul>
        <li>New accounts get free credits. More can be bought in packs; payments are processed by Razorpay, and prices are shown in Indian rupees at checkout.</li>
        <li>Credits are spent when a planning chat, a build or an edit finishes successfully. Repair attempts and failed runs are not charged.</li>
        <li>Credits do not expire, have no cash value and can&apos;t be transferred or withdrawn.</li>
        <li>Refunds are covered in the <a href="/refund">Refund Policy</a>.</li>
      </ul>

      <h2>Your apps and code</h2>
      <p>You own the apps and code you create with Tendril, and you can export it (ZIP, GitHub, self-host). Tendril keeps no claim on it. Your code stays yours if you stop using Tendril. You are responsible for checking that your app works as you need, follows the rules of any app store you publish to, and doesn&apos;t infringe anyone&apos;s rights.</p>

      <h2>Content from AI</h2>
      <p>Generated code and text come from AI models and can contain mistakes. Tendril checks changes before showing them, but we can&apos;t promise an app is error-free, secure or accepted by an app store. Review it before you publish or rely on it.</p>

      <h2>What you may not do</h2>
      <ul>
        <li>Use Tendril for anything unlawful, or to build apps that are harmful, deceptive or infringe others&apos; rights.</li>
        <li>Attack, overload or probe the service, or work around its limits and credit rules.</li>
        <li>Resell access to Tendril or use it to build a competing service from its outputs at scale.</li>
      </ul>

      <h2>Third-party services</h2>
      <p>Tendril works with services such as GitHub, Expo, Supabase and Razorpay. Using them through Tendril is also subject to their own terms.</p>

      <h2>Availability and liability</h2>
      <p>Tendril is provided &quot;as is&quot;, without promises of uninterrupted or error-free service. To the extent the law allows, our total liability to you for any claim is limited to the amount you paid us in the three months before the claim, and we are not liable for indirect or consequential loss, such as lost profits or data.</p>

      <h2>Ending your use</h2>
      <p>You can stop using Tendril at any time. We may suspend or close accounts that break these terms. To delete your account and data, email us.</p>

      <h2>Changes and law</h2>
      <p>We may update these terms and will change the date above when we do; continuing to use Tendril means you accept the update. These terms are governed by the laws of India.</p>

      <h2>Contact</h2>
      <p>Questions or problems: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
    </LegalPage>
  )
}
