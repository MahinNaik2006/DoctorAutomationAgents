import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { apiError, readJson, requireString } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import {
  cancelAppointment,
  createAvailabilityRule,
  createDoctor,
  createService,
  createUser,
  deleteAvailabilityRule,
  deleteDoctor,
  deletePatient,
  deleteService,
  deleteUser,
  getAppointment,
  getClinicById,
  listAppointments,
  listAudit,
  listAvailabilityRules,
  listDoctors,
  listNotifications,
  listPatients,
  listServices,
  listUsers,
  rescheduleAppointment,
  updateClinic,
  updateDoctor,
  updatePatient,
  updateService,
  updateUser,
  getDashboardStats,
  getDailyOverview,
  getSlotSuggestions,
} from "@/lib/db";
import { confirmAppointment, refundAppointment } from "@/lib/payments";
import { getClinicConnector, connectorHealth } from "@/lib/connectors";
import { bookingSummary } from "@/lib/integration-layer";
import { testNotification } from "@/lib/notifications";
import { hashPassword } from "@/lib/password";
import { AppError } from "@/lib/errors";
import type { ConnectorId, Lang } from "@/lib/types";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ resource: string }> };
const CONNECTORS: ConnectorId[] = ["mock", "rest", "google", "fhir"];
const LANGUAGES: Lang[] = ["en", "kn", "hi"];

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : Number(value) || fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function connector(value: unknown, fallback: ConnectorId = "mock"): ConnectorId {
  const id = text(value);
  return CONNECTORS.includes(id as ConnectorId) ? (id as ConnectorId) : fallback;
}

function language(value: unknown, fallback: Lang = "en"): Lang {
  const lang = text(value) as Lang;
  return LANGUAGES.includes(lang) ? lang : fallback;
}

async function resource(request: Request, { params }: Params) {
  const admin = requireAdmin(request);
  const clinic = getClinicById(admin.clinicId);
  if (!clinic) throw new AppError("Clinic not found.", 404);
  const name = (await params).resource;
  return { admin, clinic, name, url: new URL(request.url) };
}

export async function GET(request: Request, context: Params) {
  try {
    const { admin, clinic, name } = await resource(request, context);
    switch (name) {
      case "dashboard":
        return NextResponse.json({
          stats: getDashboardStats(clinic.id),
          daily: getDailyOverview(clinic.id),
          suggestions: getSlotSuggestions(clinic.id),
          clinic: { id: clinic.id, name: clinic.name, connector: connectorHealth(clinic) },
        });
      case "appointments":
        return NextResponse.json(listAppointments(clinic.id).map((item) => bookingSummary(clinic, item)));
      case "doctors":
        return NextResponse.json(listDoctors(clinic.id, false));
      case "services":
        return NextResponse.json(listServices(clinic.id));
      case "patients":
        return NextResponse.json(listPatients(clinic.id));
      case "staff":
        return NextResponse.json(listUsers(clinic.id));
      case "availability":
        return NextResponse.json(listAvailabilityRules(clinic.id));
      case "policies":
        return NextResponse.json(clinic.policy);
      case "faq":
        return NextResponse.json(clinic.faq);
      case "widget":
        return NextResponse.json(clinic.widget);
      case "ai":
        return NextResponse.json(clinic.aiSettings);
      case "logs":
        return NextResponse.json({ audit: listAudit(clinic.id), notifications: listNotifications(clinic.id) });
      case "notifications":
        return NextResponse.json(listNotifications(clinic.id));
      case "connectors":
        return NextResponse.json(connectorHealth(clinic));
      case "me":
        return NextResponse.json({ user: admin.user, role: admin.role, clinicId: admin.clinicId });
      default:
        throw new AppError("Unknown admin resource.", 404);
    }
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request, context: Params) {
  try {
    const { clinic, name } = await resource(request, context);
    const body = await readJson(request);

    if (name === "doctors") {
      const doctor = createDoctor({
        id: text(body.id) || `doc-${randomUUID()}`,
        clinicId: clinic.id,
        name: requireString(body.name, "name", 120),
        specialty: requireString(body.specialty, "specialty", 120),
        title: text(body.title, "Consultant"),
        agentId: text(body.agentId),
        workingDays: array(body.workingDays).map((day) => num(day)).filter((day) => day >= 0 && day <= 6),
        startTime: text(body.startTime, "09:00"),
        endTime: text(body.endTime, "18:00"),
        slotMinutes: Math.max(10, num(body.slotMinutes, 30)),
        lunchStart: text(body.lunchStart),
        lunchEnd: text(body.lunchEnd),
        timezone: text(body.timezone, clinic.timezone),
        telehealth: bool(body.telehealth, true),
        active: bool(body.active, true),
        connectorId: connector(body.connectorId, clinic.connectorId),
        externalId: text(body.externalId),
      });
      return NextResponse.json(doctor, { status: 201 });
    }

    if (name === "services") {
      const service = createService({
        id: text(body.id) || `svc-${randomUUID()}`,
        clinicId: clinic.id,
        name: requireString(body.name, "name", 120),
        description: text(body.description),
        durationMinutes: Math.max(10, num(body.durationMinutes, 30)),
        feeCents: Math.max(0, num(body.feeCents)),
        currency: text(body.currency, clinic.currency),
        active: bool(body.active, true),
      });
      return NextResponse.json(service, { status: 201 });
    }

    if (name === "staff") {
      const user = createUser({
        clinicId: clinic.id,
        email: requireString(body.email, "email", 200).toLowerCase(),
        name: requireString(body.name, "name", 120),
        passwordHash: hashPassword(requireString(body.password, "password", 200)),
        role: text(body.role, "staff") === "owner" ? "owner" : "staff",
      });
      return NextResponse.json(user, { status: 201 });
    }

    if (name === "availability") {
      const rule = createAvailabilityRule({
        id: text(body.id) || `rule-${randomUUID()}`,
        clinicId: clinic.id,
        doctorId: requireString(body.doctorId, "doctorId", 100),
        dateFrom: text(body.dateFrom),
        dateTo: text(body.dateTo),
        weekday: body.weekday === null || body.weekday === undefined || body.weekday === "" ? null : num(body.weekday),
        type: (["holiday", "blocked", "break"].includes(text(body.type)) ? text(body.type) : "blocked") as "holiday" | "blocked" | "break",
        startTime: text(body.startTime),
        endTime: text(body.endTime),
        reason: text(body.reason),
        createdAt: new Date().toISOString(),
      });
      return NextResponse.json(rule, { status: 201 });
    }

    if (name === "notifications") {
      const channel = (["sms", "whatsapp", "email"].includes(text(body.channel)) ? text(body.channel) : "sms") as "sms" | "whatsapp" | "email";
      return NextResponse.json(await testNotification(clinic, channel), { status: 201 });
    }

    throw new AppError("This resource does not accept POST.", 405);
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, context: Params) {
  try {
    const { clinic, name, url } = await resource(request, context);
    const body = await readJson(request);
    const id = url.searchParams.get("id") || text(body.id);

    if (name === "appointments") {
      const appointment = getAppointment(clinic.id, id);
      if (!appointment) throw new AppError("Appointment not found.", 404);
      const action = text(body.action, "cancel");
      if (action === "confirm") return NextResponse.json(await confirmAppointment(clinic, id));
      if (action === "reschedule") {
        const updated = rescheduleAppointment(clinic.id, id, text(body.date), text(body.time));
        await getClinicConnector(clinic).rescheduleAppointment({ clinic }, updated);
        return NextResponse.json(updated);
      }
      if (action === "refund") return NextResponse.json(await refundAppointment(clinic, id, text(body.reason, "staff_refund")));
      const cancelled = cancelAppointment(clinic.id, id, text(body.reason, "cancelled_by_clinic"));
      await getClinicConnector(clinic).cancelAppointment({ clinic }, cancelled);
      return NextResponse.json(cancelled);
    }

    if (name === "doctors") {
      const patch = Object.fromEntries(
        Object.entries(body).filter(([key]) => [
          "name", "specialty", "title", "agentId", "workingDays", "startTime", "endTime",
          "slotMinutes", "lunchStart", "lunchEnd", "timezone", "telehealth", "active",
          "connectorId", "externalId",
        ].includes(key)),
      );
      return NextResponse.json(updateDoctor(clinic.id, id, patch));
    }

    if (name === "services") {
      const patch = Object.fromEntries(
        Object.entries(body).filter(([key]) => ["name", "description", "durationMinutes", "feeCents", "currency", "active"].includes(key)),
      );
      return NextResponse.json(updateService(clinic.id, id, patch));
    }

    if (name === "staff") {
      const patch: Record<string, unknown> = Object.fromEntries(
        Object.entries(body).filter(([key]) => ["name", "email", "role", "active"].includes(key)),
      );
      if (body.password) patch.passwordHash = hashPassword(requireString(body.password, "password", 200));
      return NextResponse.json(updateUser(id, clinic.id, patch));
    }

    if (name === "patients") {
      const patch = Object.fromEntries(
        Object.entries(body).filter(([key]) => ["name", "email", "language"].includes(key)),
      );
      if (typeof patch.language === "string") patch.language = language(patch.language);
      return NextResponse.json(updatePatient(clinic.id, id, patch as { name?: string; email?: string; language?: Lang }));
    }

    if (name === "policies") return NextResponse.json(updateClinic(clinic.id, { policy: body }).policy);
    if (name === "widget") return NextResponse.json(updateClinic(clinic.id, { widget: body }).widget);
    if (name === "ai") return NextResponse.json(updateClinic(clinic.id, { aiSettings: body }).aiSettings);
    if (name === "faq") {
      if (!Array.isArray(body.faq)) throw new AppError("faq must be an array.");
      return NextResponse.json(updateClinic(clinic.id, { faq: body.faq }).faq);
    }

    throw new AppError("This resource does not accept PATCH.", 405);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, context: Params) {
  try {
    const { clinic, name, url } = await resource(request, context);
    const id = url.searchParams.get("id") || "";
    if (!id) throw new AppError("id is required.");

    if (name === "doctors") deleteDoctor(clinic.id, id);
    else if (name === "services") deleteService(clinic.id, id);
    else if (name === "staff") deleteUser(id, clinic.id);
    else if (name === "patients") deletePatient(clinic.id, id);
    else if (name === "availability") deleteAvailabilityRule(clinic.id, id);
    else throw new AppError("This resource does not accept DELETE.", 405);

    return NextResponse.json({ deleted: true, id });
  } catch (error) {
    return apiError(error);
  }
}
