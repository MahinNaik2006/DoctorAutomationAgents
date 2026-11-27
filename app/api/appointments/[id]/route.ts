import { NextResponse } from "next/server";
import { apiError, optionalString, readJson } from "@/lib/api";
import { resolveClinic } from "@/lib/tenant";
import { getAdminContext } from "@/lib/auth";
import { cancelAppointment, createConversation, getAppointment, getVerification, normalizePhone, rescheduleAppointment, updateConversation } from "@/lib/db";
import { hashVerificationToken } from "@/lib/otp";
import { bookingSummary, executeTool } from "@/lib/integration-layer";
import { getClinicConnector } from "@/lib/connectors";
import { confirmAppointment } from "@/lib/payments";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function authorize(request: Request, clinicId: string, phone: string, token: string): boolean {
  const admin = getAdminContext(request);
  if (admin?.clinicId === clinicId) return true;
  if (!token) return false;
  const verification = getVerification(clinicId, hashVerificationToken(token));
  return Boolean(verification && !verification.used && verification.phone === normalizePhone(phone));
}

export async function GET(request: Request, { params }: Params) {
  try {
    const clinic = resolveClinic(request);
    const { id } = await params;
    const url = new URL(request.url);
    const phone = url.searchParams.get("phone") || "";
    const token = url.searchParams.get("token") || "";
    if (!authorize(request, clinic.id, phone, token)) throw new AppError("Not authorized to view this appointment.", 401);
    const appointment = getAppointment(clinic.id, id);
    if (!appointment) throw new AppError("Appointment not found.", 404);
    return NextResponse.json({ appointment, summary: bookingSummary(clinic, appointment) });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const clinic = resolveClinic(request);
    const { id } = await params;
    const body = await readJson(request);
    const url = new URL(request.url);
    const phone = String(url.searchParams.get("phone") || body.phone || "");
    const token = String(body.verificationToken || url.searchParams.get("token") || "");
    const admin = getAdminContext(request);
    if (!authorize(request, clinic.id, phone, token)) throw new AppError("Not authorized to change this appointment.", 401);
    const action = optionalString(body.action, 30) || "cancel";

    if (action === "confirm") {
      if (!admin) throw new AppError("Only clinic staff can confirm an appointment.", 403);
      const appointment = await confirmAppointment(clinic, id);
      return NextResponse.json({ appointment, summary: bookingSummary(clinic, appointment) });
    }

    if (admin) {
      const appointment = getAppointment(clinic.id, id);
      if (!appointment) throw new AppError("Appointment not found.", 404);
      const connector = getClinicConnector(clinic);
      if (action === "reschedule") {
        const updated = rescheduleAppointment(clinic.id, id, optionalString(body.date, 10), optionalString(body.time, 5));
        await connector.rescheduleAppointment({ clinic }, updated);
        return NextResponse.json({ appointment: bookingSummary(clinic, updated) });
      }
      const cancelled = cancelAppointment(clinic.id, id, optionalString(body.reason, 200) || "cancelled_by_clinic");
      await connector.cancelAppointment({ clinic }, cancelled);
      return NextResponse.json({ appointment: bookingSummary(clinic, cancelled) });
    }

    const verification = getVerification(clinic.id, hashVerificationToken(token));
    if (!verification?.patientId) throw new AppError("Verification is invalid or expired.", 401);
    const base = createConversation(clinic.id, "en");
    const conversation = updateConversation(clinic.id, base.id, {
      patientId: verification.patientId,
      state: { ...base.state, patientId: verification.patientId, appointmentId: id },
    });
    const context = {
      clinic, conversationId: conversation.id, language: "en" as const, verificationToken: token,
      ip: request.headers.get("x-forwarded-for") || "",
    };
    const result = action === "reschedule"
      ? await executeTool("update_booking", { appointmentId: id, date: optionalString(body.date, 10), time: optionalString(body.time, 5) }, context)
      : await executeTool("cancel_booking", { appointmentId: id, reason: optionalString(body.reason, 200) || "cancelled" }, context);
    if (!result.ok) throw new AppError(result.error || "Could not update appointment.", 409);
    const appointment = getAppointment(clinic.id, id);
    return NextResponse.json({ ...result.data, appointment: appointment ? bookingSummary(clinic, appointment) : undefined });
  } catch (error) {
    return apiError(error);
  }
}
