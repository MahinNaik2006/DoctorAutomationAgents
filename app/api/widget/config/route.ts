import { NextResponse } from "next/server";
import { resolveClinic } from "@/lib/tenant";
import { translate } from "@/lib/i18n";
import { agentInfo } from "@/lib/agents";
import { getStripeConfigured } from "@/lib/payments";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const clinic = resolveClinic(request);
  return NextResponse.json({
    id: clinic.id,
    slug: clinic.slug,
    name: clinic.name,
    logoUrl: clinic.logoUrl,
    primaryColor: clinic.primaryColor,
    welcomeMessage: clinic.welcomeMessage,
    languages: clinic.languages,
    timezone: clinic.timezone,
    currency: clinic.currency,
    widget: clinic.widget,
    faq: clinic.faq,
    policy: clinic.policy,
    emergencyNumber: clinic.emergencyNumber,
    address: clinic.address,
    phone: clinic.phone,
    ai: agentInfo(clinic),
    payments: { mode: clinic.paymentMode, methods: clinic.policy.paymentMethods, stripe: getStripeConfigured() },
    connector: clinic.connectorId,
    strings: Object.fromEntries(
      ["chat.title", "chat.welcome", "chat.placeholder", "patient.consent", "emergency.title", "emergency.body"]
        .map((key) => [key, translate("en", key as Parameters<typeof translate>[1])]),
    ),
  });
}
