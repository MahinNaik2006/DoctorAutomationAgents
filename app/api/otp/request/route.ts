import { NextResponse } from "next/server";
import { apiError, readJson, requireString } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";
import { requestOtp } from "@/lib/otp";
import { resolveClinic } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "otp-request", 8, 10 * 60_000);
    const body = await readJson(request);
    const clinic = resolveClinic(request);
    const phone = requireString(body.phone, "phone", 20);
    const result = await requestOtp(clinic, phone);
    return NextResponse.json(result);
  } catch (error) {
    return apiError(error);
  }
}
