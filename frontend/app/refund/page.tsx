import { LegalPage } from "@/components/home/legal-page"
import { pageMetadata } from "@/lib/seo"
import { SUPPORT_EMAIL } from "@/lib/site"

export const metadata = pageMetadata({ title: "Refund Policy", description: "When Tendril refunds a payment, and how to ask.", path: "/refund" })

export default function RefundPage() {
  return (
    <LegalPage title="Refund Policy">
      <p>Tendril sells prepaid credits. This page explains when you get your money back.</p>

      <h2>What is refunded</h2>
      <ul>
        <li><strong>You were charged but the credits weren&apos;t added</strong> to your account.</li>
        <li><strong>You were charged twice</strong> for the same purchase.</li>
        <li>Any other payment error on our side, such as a wrong amount.</li>
      </ul>
      <p>In these cases we add the credits you paid for, or return the money if you prefer.</p>

      <h2>What is not refunded</h2>
      <p>Credits you bought and received are not refundable, whether used or unused. They never expire, so there is no loss if you don&apos;t use them right away.</p>

      <h2>Credits spent on a run</h2>
      <p>You are only charged for work that lands. Repair attempts and failed or reverted runs cost nothing. If a run was charged and you think it shouldn&apos;t have been, write to us and we will look at it; where we agree, we return the credits.</p>

      <h2>How to ask</h2>
      <p>Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from the address on your account, with the payment id from your Razorpay receipt (starts with <code>pay_</code>) and what went wrong. We reply within a few working days. Refunds to your bank, card or UPI account are made through Razorpay and usually reach you in 5 to 7 working days after we approve them.</p>
    </LegalPage>
  )
}
