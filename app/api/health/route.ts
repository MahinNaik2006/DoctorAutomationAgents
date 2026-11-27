import { NextResponse } from "next/server";
import { listClinics } from "@/lib/db";
import { connectorHealth } from "@/lib/connectors";
import { agentInfo } from "@/lib/agents";
import { getStripeConfigured } from "@/lib/payments";

export const dynamic = "force-dynamic";

export async function GET() {
  const clinics = listClinics();
  return NextResponse.json({
    status: "ok",
    version: "2.0.0",
    time: new Date().toISOString(),
    ai: { configured: Boolean(process.env.OPENAI_API_KEY || process.env.AI_API_KEY), model: clinics[0]?.aiSettings.model || "" },
    payments: {
      stripe: getStripeConfigured(),
      notificationProvider: process.env.NOTIFICATION_PROVIDER || "mock",
    },
    clinics: clinics.map((clinic) => ({
      id: clinic.id, slug: clinic.slug, name: clinic.name,
      connector: connectorHealth(clinic),
      ai: agentInfo(clinic),
      testPayment: clinic.paymentMode === "test",
    })),
  });
}
