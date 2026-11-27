import { NextResponse } from "next/server";
import { resolveClinic } from "@/lib/tenant";
import { expireHolds, listDoctors, listServices } from "@/lib/db";
import { connectorHealth } from "@/lib/connectors";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const clinic = resolveClinic(request);
  expireHolds(clinic.id);
  return NextResponse.json({
    clinic: {
      id: clinic.id, name: clinic.name, logoUrl: clinic.logoUrl, primaryColor: clinic.primaryColor,
      address: clinic.address, phone: clinic.phone, emergencyNumber: clinic.emergencyNumber,
      timezone: clinic.timezone, currency: clinic.currency, policy: clinic.policy, faq: clinic.faq,
    },
    doctors: listDoctors(clinic.id).map((doctor) => ({
      id: doctor.id, name: doctor.name, specialty: doctor.specialty, title: doctor.title,
      workingDays: doctor.workingDays, startTime: doctor.startTime, endTime: doctor.endTime,
      telehealth: doctor.telehealth, connectorId: doctor.connectorId,
    })),
    services: listServices(clinic.id).filter((service) => service.active).map((service) => ({
      id: service.id, name: service.name, description: service.description,
      durationMinutes: service.durationMinutes, feeCents: service.feeCents, currency: service.currency,
    })),
    connector: connectorHealth(clinic),
  });
}
