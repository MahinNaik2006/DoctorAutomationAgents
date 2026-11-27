import { NextResponse } from "next/server";
import { apiError, optionalString, readJson, requireString } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";
import { verifyOtp } from "@/lib/otp";
import { resolveClinic } from "@/lib/tenant";
import { normalizeLang } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "otp-verify", 12, 10 * 60_000);
    const body = await readJson(request);
    const clinic = resolveClinic(request);
    const result = await verifyOtp(clinic, {
      challengeId: requireString(body.challengeId, "challengeId", 100),
      phone: requireString(body.phone, "phone", 20),
      code: requireString(body.code, "code", 10),
      name: optionalString(body.name, 120),
      email: optionalString(body.email, 200),
      language: normalizeLang(body.language),
      consent: body.consent === true,
    });
    return NextResponse.json(result);
  } catch (error) {
    return apiError(error);
  }
}
