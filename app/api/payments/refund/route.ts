import { NextResponse } from "next/server";
import { apiError, optionalString, readJson, requireString } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { getClinicById, getAppointment } from "@/lib/db";
import { refundAppointment } from "@/lib/payments";
import { bookingSummary } from "@/lib/integration-layer";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const admin = requireAdmin(request, ["owner", "admin"]);
    const clinic = getClinicById(admin.clinicId);
    if (!clinic) throw new AppError("Clinic not found.", 404);
    const body = await readJson(request);
    const appointmentId = requireString(body.appointmentId, "appointmentId", 100);
    const appointment = getAppointment(clinic.id, appointmentId);
    if (!appointment) throw new AppError("Appointment not found.", 404);
    const updated = await refundAppointment(clinic, appointmentId, optionalString(body.reason, 500) || "staff_refund", admin.user.id);
    return NextResponse.json({ appointment: updated, summary: bookingSummary(clinic, updated) });
  } catch (error) {
    return apiError(error);
  }
}
