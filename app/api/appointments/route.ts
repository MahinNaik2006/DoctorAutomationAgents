import { NextResponse } from "next/server";
import { apiError, optionalString, readJson, requireString } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";
import { resolveClinic } from "@/lib/tenant";
import { createConversation, getVerification, listAppointments, normalizePhone, updateConversation } from "@/lib/db";
import { hashVerificationToken } from "@/lib/otp";
import { bookingSummary, executeTool } from "@/lib/integration-layer";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const clinic = resolveClinic(request);
    const url = new URL(request.url);
    const token = url.searchParams.get("token") || "";
    const phone = url.searchParams.get("phone") || "";
    if (!token) throw new AppError("Verification token required.", 401);
    const verification = getVerification(clinic.id, hashVerificationToken(token));
    if (!verification || verification.used || verification.phone !== normalizePhone(phone)) {
      throw new AppError("Verification is invalid or expired.", 401);
    }
    const appointments = listAppointments(clinic.id, verification.patientId);
    return NextResponse.json({
      patientId: verification.patientId,
      appointments: appointments.map((appointment) => bookingSummary(clinic, appointment)),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "appointment-create", 20, 10 * 60_000);
    const body = await readJson(request);
    const clinic = resolveClinic(request);
    const token = requireString(body.verificationToken, "verificationToken", 200);
    const verification = getVerification(clinic.id, hashVerificationToken(token));
    if (!verification || verification.used || !verification.patientId) throw new AppError("Verify your number first.", 401);
    const conversation = updateConversation(clinic.id, createConversation(clinic.id, "en").id, { patientId: verification.patientId });
    const result = await executeTool("hold_slot", {
      doctorId: requireString(body.doctorId, "doctorId", 100),
      serviceId: requireString(body.serviceId, "serviceId", 100),
      date: requireString(body.date, "date", 10),
      time: requireString(body.time, "time", 5),
      reason: optionalString(body.reason, 500) || "Consultation",
    }, {
      clinic, conversationId: conversation.id, language: "en", verificationToken: token,
      ip: request.headers.get("x-forwarded-for") || "",
    });
    if (!result.ok) throw new AppError(result.error || "Could not hold slot.", 409);
    return NextResponse.json({ ...result.data, conversationId: conversation.id }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
