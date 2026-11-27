import { NextResponse } from "next/server";
import { resolveClinic } from "@/lib/tenant";
import { expireHolds, getAvailableSlots, getDoctor } from "@/lib/db";
import { dateLabel, timeLabel } from "@/lib/slots";
import { AppError } from "@/lib/errors";
import { apiError } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    enforceRateLimit(request, "slots", 60, 60_000);
    const clinic = resolveClinic(request);
    const url = new URL(request.url);
    const doctorId = url.searchParams.get("doctorId") || "";
    const date = url.searchParams.get("date") || "";
    if (!doctorId || !date) throw new AppError("doctorId and date are required.");
    expireHolds(clinic.id);
    const doctor = getDoctor(clinic.id, doctorId);
    if (!doctor) throw new AppError("Doctor not found for this clinic.", 404);
    const slots = getAvailableSlots(clinic.id, doctorId, date);
    return NextResponse.json({
      doctorId, date, label: dateLabel(date, "en"), slots,
      labels: Object.fromEntries(slots.map((time) => [time, timeLabel(time, "en")])),
      connector: clinic.connectorId,
    });
  } catch (error) {
    return apiError(error);
  }
}
