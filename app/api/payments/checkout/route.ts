import { NextResponse } from "next/server";
import { apiError, optionalString, readJson, requireString } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";
import { resolveClinic } from "@/lib/tenant";
import { getAdminContext } from "@/lib/auth";
import { getAppointment, getVerification, normalizePhone } from "@/lib/db";
import { hashVerificationToken } from "@/lib/otp";
import { createCheckout } from "@/lib/payments";
import { AppError } from "@/lib/errors";
import type { PaymentMethod } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "checkout", 12, 10 * 60_000);
    const body = await readJson(request);
    const clinic = resolveClinic(request);
    const appointmentId = requireString(body.appointmentId, "appointmentId", 100);
    const appointment = getAppointment(clinic.id, appointmentId);
    if (!appointment) throw new AppError("Appointment not found.", 404);

    const admin = getAdminContext(request);
    if (!admin || admin.clinicId !== clinic.id) {
      const token = requireString(body.verificationToken, "verificationToken", 200);
      const phone = optionalString(body.phone, 20);
      const verification = getVerification(clinic.id, hashVerificationToken(token));
      if (!verification || verification.used || verification.phone !== normalizePhone(phone) || verification.patientId !== appointment.patientId) {
        throw new AppError("Not authorized to pay for this appointment.", 401);
      }
    }

    const rawMethod = optionalString(body.method, 20) || "upi";
    const methods: PaymentMethod[] = ["upi", "card", "netbanking", "demo"];
    const method = (methods.includes(rawMethod as PaymentMethod) ? rawMethod : "upi") as PaymentMethod;
    const result = await createCheckout(clinic, appointment, method);
    return NextResponse.json({ ...result, appointmentId, amountCents: appointment.amountCents, currency: appointment.currency });
  } catch (error) {
    return apiError(error);
  }
}
