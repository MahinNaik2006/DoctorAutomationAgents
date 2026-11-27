import { NextResponse } from "next/server";
import { apiError } from "@/lib/api";
import { requireInternal } from "@/lib/auth";
import { expireHolds, listClinics } from "@/lib/db";
import { sendReminders } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    requireInternal(request);
    const expired = expireHolds();
    const results = [] as Array<{ clinicId: string; scanned: number; sent: number }>;
    for (const clinic of listClinics()) {
      if (!clinic.active) continue;
      results.push({ clinicId: clinic.id, ...(await sendReminders(clinic)) });
    }
    return NextResponse.json({ ok: true, expiredHolds: expired, reminders: results, at: new Date().toISOString() });
  } catch (error) {
    return apiError(error);
  }
}
