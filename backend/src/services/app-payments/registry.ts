import type { PaymentProviderId } from "@app/shared/payments/providers"
import type { PaymentGateway } from "./gateway"
import { razorpayGateway } from "./razorpay"

const GATEWAYS: Record<PaymentProviderId, PaymentGateway> = { razorpay: razorpayGateway }

export const gatewayFor = (id: PaymentProviderId): PaymentGateway => GATEWAYS[id]
