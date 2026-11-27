import { NextResponse } from "next/server";
import { apiError, optionalString, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { getClinicById } from "@/lib/db";
import { testNotification } from "@/lib/notifications";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const admin = requireAdmin(request);
    const clinic = getClinicById(admin.clinicId);
    if (!clinic) throw new AppError("Clinic not found.", 404);
    const body = await readJson(request);
    const channel = optionalString(body.channel, 20) || "sms";
    if (!["sms", "whatsapp", "email"].includes(channel)) throw new AppError("Unknown notification channel.");
    return NextResponse.json(await testNotification(clinic, channel as "sms" | "whatsapp" | "email"));
  } catch (error) {
    return apiError(error);
  }
}
