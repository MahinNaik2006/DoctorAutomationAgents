import { getAvailableSlots } from "../db";
import type { Appointment, Clinic } from "../types";
import type { BookingConnector, ConnectorResult } from "./types";
import { configured } from "./types";

function tokenFor(clinic: Clinic): string {
  return clinic.restTokenEnv ? process.env[clinic.restTokenEnv] || "" : "";
}

async function request(
  clinic: Clinic,
  path: string,
  init: RequestInit = {},
): Promise<Record<string, unknown>> {
  const base = clinic.restBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(tokenFor(clinic) ? { Authorization: `Bearer ${tokenFor(clinic)}` } : {}),
      "x-medibook-clinic": clinic.id,
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`Clinic REST API returned ${response.status} for ${path}`);
  }
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function simulated(details: Record<string, unknown> = {}): ConnectorResult {
  return {
    simulated: true,
    warning: "REST backend URL is not configured; local mock backend is used and clearly labelled.",
    details,
  };
}

export const restConnector: BookingConnector = {
  id: "rest",
  label: "Generic REST clinic API",
  async getAvailability(context, date) {
    if (!configured(context.clinic.restBaseUrl) || !context.doctor) {
      return { ...simulated({ backend: "local" }), slots: getAvailableSlots(context.clinic.id, context.doctor?.id || "", date) };
    }
    const data = await request(
      context.clinic,
      `/doctors/${encodeURIComponent(context.doctor.externalId || context.doctor.id)}/slots?date=${encodeURIComponent(date)}`,
    );
    const raw = data.slots;
    const slots = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
    return { simulated: false, slots, details: { backend: "rest" } };
  },
  async hold(context, slot) {
    if (!configured(context.clinic.restBaseUrl)) return simulated({ slot });
    const data = await request(context.clinic, "/holds", {
      method: "POST",
      body: JSON.stringify({ doctorExternalId: context.doctor?.externalId || context.doctor?.id, ...slot }),
    });
    return { simulated: false, externalId: typeof data.id === "string" ? data.id : undefined, details: { backend: "rest" } };
  },
  async releaseHold(context, externalId) {
    if (!configured(context.clinic.restBaseUrl)) return simulated();
    await request(context.clinic, `/holds/${encodeURIComponent(externalId)}`, { method: "DELETE" });
    return { simulated: false, details: { backend: "rest" } };
  },
  async createAppointment(context, appointment: Appointment) {
    if (!configured(context.clinic.restBaseUrl)) return simulated({ appointmentId: appointment.id });
    const data = await request(context.clinic, "/appointments", {
      method: "POST",
      body: JSON.stringify(mapAppointment(appointment)),
    });
    return { simulated: false, externalId: typeof data.id === "string" ? data.id : undefined, details: { backend: "rest" } };
  },
  async confirmAppointment(context, appointment) {
    if (!configured(context.clinic.restBaseUrl)) return simulated();
    const id = appointment.externalAppointmentId;
    if (!id) return { simulated: true, warning: "No external appointment id available." };
    await request(context.clinic, `/appointments/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "confirmed" }),
    });
    return { simulated: false, details: { backend: "rest" } };
  },
  async cancelAppointment(context, appointment) {
    if (!configured(context.clinic.restBaseUrl)) return simulated();
    const id = appointment.externalAppointmentId;
    if (!id) return { simulated: true, warning: "No external appointment id available." };
    await request(context.clinic, `/appointments/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "cancelled", reason: appointment.cancellationReason || "cancelled" }),
    });
    return { simulated: false, details: { backend: "rest" } };
  },
  async rescheduleAppointment(context, appointment) {
    if (!configured(context.clinic.restBaseUrl)) return simulated();
    const id = appointment.externalAppointmentId;
    if (!id) return { simulated: true, warning: "No external appointment id available." };
    await request(context.clinic, `/appointments/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ date: appointment.date, time: appointment.time, status: appointment.status }),
    });
    return { simulated: false, details: { backend: "rest" } };
  },
};

function mapAppointment(appointment: Appointment): Record<string, unknown> {
  return {
    id: appointment.id, patientId: appointment.patientId, doctorId: appointment.doctorId,
    serviceId: appointment.serviceId, date: appointment.date, time: appointment.time,
    reason: appointment.reason, status: appointment.status, language: appointment.language,
    paymentStatus: appointment.paymentStatus,
  };
}
