import { NextResponse } from "next/server";
import { apiError, readJson, requireString } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";
import { resolveClinic } from "@/lib/tenant";
import { bookingSummary } from "@/lib/integration-layer";
import { confirmDemoPayment, type DemoOutcome } from "@/lib/payments";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const OUTCOMES: DemoOutcome[] = ["success", "failure", "pending", "timeout", "duplicate"];

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "payment-demo", 20, 10 * 60_000);
    const body = await readJson(request);
    const clinic = resolveClinic(request);
    const appointmentId = requireString(body.appointmentId, "appointmentId", 100);
    const token = requireString(body.token, "token", 1000);
    const rawOutcome = requireString(body.outcome, "outcome", 20);
    if (!OUTCOMES.includes(rawOutcome as DemoOutcome)) throw new AppError("Unknown demo outcome.");
    const appointment = await confirmDemoPayment(clinic.id, appointmentId, token, rawOutcome as DemoOutcome);
    return NextResponse.json({ appointment, summary: bookingSummary(clinic, appointment), outcome: rawOutcome });
  } catch (error) {
    return apiError(error);
  }
}
