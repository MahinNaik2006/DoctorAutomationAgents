import { getAvailableSlots } from "../db";
import type { Appointment } from "../types";
import type { BookingConnector, ConnectorResult } from "./types";
import { configured } from "./types";

function toFhirAppointment(appointment: Appointment, status: string): Record<string, unknown> {
  return {
    resourceType: "Appointment",
    id: appointment.id,
    status,
    serviceType: [{ coding: [{ system: "http://medibook.local/service", code: appointment.serviceId }] }],
    participant: [
      { actor: { reference: `Patient/${appointment.patientId}` }, status: "accepted" },
      { actor: { reference: `Practitioner/${appointment.doctorId}` }, status: "accepted" },
    ],
    start: `${appointment.date}T${appointment.time}:00`,
    end: `${appointment.date}T${appointment.time}:00`,
    comment: appointment.reason,
    reasonCode: appointment.safetyFlags.map((flag) => ({ text: flag })),
  };
}

async function fhirRequest(clinicBase: string, path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const response = await fetch(`${clinicBase.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { "Content-Type": "application/fhir+json", Accept: "application/fhir+json", ...(init.headers || {}) },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`FHIR endpoint returned ${response.status} for ${path}`);
  const text = await response.text();
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function simulated(resource: Record<string, unknown>): ConnectorResult {
  return {
    simulated: true,
    warning: "FHIR endpoint is not configured; a mapped FHIR R4 payload is shown for review and no external write occurred.",
    details: { resource },
  };
}

export const fhirConnector: BookingConnector = {
  id: "fhir",
  label: "FHIR R4 Appointment (ready)",
  async getAvailability(context, date) {
    if (!configured(context.clinic.fhirBaseUrl) || !context.doctor) {
      return { ...simulated({ resourceType: "Bundle", type: "searchset", total: 0 }), slots: getAvailableSlots(context.clinic.id, context.doctor?.id || "", date) };
    }
    const bundle = await fhirRequest(
      context.clinic.fhirBaseUrl,
      `/Slot?practitioner=${encodeURIComponent(context.doctor.externalId || context.doctor.id)}&date=${encodeURIComponent(date)}`,
    );
    const entries = Array.isArray(bundle.entry) ? bundle.entry : [];
    const slots = entries.flatMap((entry) => {
      if (typeof entry !== "object" || entry === null) return [];
      const resource = (entry as Record<string, unknown>).resource as Record<string, unknown> | undefined;
      const start = typeof resource?.start === "string" ? resource.start.slice(11, 16) : "";
      return start ? [start] : [];
    });
    return { simulated: false, slots, details: { backend: "fhir" } };
  },
  async hold() {
    return simulated({ resourceType: "Appointment", status: "proposed" });
  },
  async releaseHold() {
    return simulated({ resourceType: "Appointment", status: "cancelled" });
  },
  async createAppointment(context, appointment) {
    if (!configured(context.clinic.fhirBaseUrl)) return simulated(toFhirAppointment(appointment, "proposed"));
    const data = await fhirRequest(context.clinic.fhirBaseUrl, "/Appointment", {
      method: "POST", body: JSON.stringify(toFhirAppointment(appointment, "proposed")),
    });
    return { simulated: false, externalId: typeof data.id === "string" ? data.id : undefined, details: { backend: "fhir" } };
  },
  async confirmAppointment(context, appointment) {
    if (!configured(context.clinic.fhirBaseUrl)) return simulated(toFhirAppointment(appointment, "booked"));
    const id = appointment.externalAppointmentId || appointment.id;
    await fhirRequest(context.clinic.fhirBaseUrl, `/Appointment/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify(toFhirAppointment({ ...appointment, status: "confirmed" }, "booked")),
    });
    return { simulated: false, details: { backend: "fhir" } };
  },
  async cancelAppointment(context, appointment) {
    if (!configured(context.clinic.fhirBaseUrl)) return simulated(toFhirAppointment(appointment, "cancelled"));
    const id = appointment.externalAppointmentId || appointment.id;
    await fhirRequest(context.clinic.fhirBaseUrl, `/Appointment/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify(toFhirAppointment({ ...appointment, status: "cancelled" }, "cancelled")),
    });
    return { simulated: false, details: { backend: "fhir" } };
  },
  async rescheduleAppointment(context, appointment) {
    if (!configured(context.clinic.fhirBaseUrl)) return simulated(toFhirAppointment(appointment, "booked"));
    const id = appointment.externalAppointmentId || appointment.id;
    await fhirRequest(context.clinic.fhirBaseUrl, `/Appointment/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify(toFhirAppointment(appointment, "booked")),
    });
    return { simulated: false, details: { backend: "fhir" } };
  },
};
