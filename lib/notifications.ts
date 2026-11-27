import { createHmac, randomUUID } from "node:crypto";
import { addNotification, getDoctor, getPatientById, listAppointments } from "./db";
import { translate, type TranslationKey } from "./i18n";
import { dateLabel, timeLabel } from "./slots";
import { appBaseUrl } from "./config";
import type { Appointment, Clinic, Lang } from "./types";

const WEBHOOK_URL = process.env.NOTIFICATION_WEBHOOK_URL || "";
const WEBHOOK_TOKEN = process.env.NOTIFICATION_WEBHOOK_TOKEN || "";
const PROVIDER = process.env.NOTIFICATION_PROVIDER || "mock";

export function buildIcs(clinic: Clinic, appointment: Appointment): string {
  const start = `${appointment.date.replace(/-/g, "")}T${appointment.time.replace(":", "")}00`;
  const endMinutes = 30;
  const [hours, minutes] = appointment.time.split(":").map(Number);
  const total = (hours || 0) * 60 + (minutes || 0) + endMinutes;
  const end = `${appointment.date.replace(/-/g, "")}T${String(Math.floor(total / 60)).padStart(2, "0")}${String(total % 60).padStart(2, "0")}00`;
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MediBook AI//Appointment//EN", "BEGIN:VEVENT",
    `UID:${appointment.id}@medibook.local`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART:${start}`, `DTEND:${end}`,
    `SUMMARY:${clinic.name} appointment ${appointment.id}`,
    `DESCRIPTION:Doctor and details: ${appointment.reason.replace(/\n/g, " ")}`,
    `LOCATION:${clinic.address.replace(/,/g, "\\,")}`, "BEGIN:VALARM", "TRIGGER:-PT60M", "ACTION:DISPLAY",
    "DESCRIPTION:Appointment reminder", "END:VALARM", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
}

function messageVariables(clinic: Clinic, appointment: Appointment): Record<string, string> {
  const doctor = getDoctor(clinic.id, appointment.doctorId);
  const patient = getPatientById(clinic.id, appointment.patientId);
  return {
    id: appointment.id,
    date: dateLabel(appointment.date, appointment.language),
    time: timeLabel(appointment.time, appointment.language),
    doctor: doctor?.name || "clinic doctor",
    clinic: clinic.name,
    address: clinic.address,
    payment: appointment.paymentStatus,
    refund: appointment.refundStatus || "none",
    link: `${appBaseUrl()}/api/appointments/${appointment.id}?clinicId=${clinic.id}&phone=${encodeURIComponent(patient?.phone || "")}`,
  };
}

async function deliver(channel: "sms" | "whatsapp" | "email", text: string, payload: Record<string, unknown>): Promise<"sent" | "simulated" | "failed"> {
  if (PROVIDER !== "rest" || !WEBHOOK_URL) return "simulated";
  try {
    const body = JSON.stringify({ channel, message: text, ...payload });
    const signature = WEBHOOK_TOKEN ? createHmac("sha256", WEBHOOK_TOKEN).update(body).digest("hex") : "";
    const response = await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(signature ? { "x-medibook-signature": signature } : {}) },
      body,
      signal: AbortSignal.timeout(8000),
    });
    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

export async function notifyAppointment(
  clinic: Clinic,
  appointment: Appointment,
  template: "booked" | "reminder" | "cancelled",
): Promise<void> {
  const language: Lang = appointment.language || "en";
  const key = `notification.${template}` as TranslationKey;
  const text = translate(language, key, messageVariables(clinic, appointment));
  const patient = getPatientById(clinic.id, appointment.patientId);
  const channel: "sms" | "whatsapp" = PROVIDER === "rest" && process.env.NOTIFICATION_CHANNEL === "whatsapp" ? "whatsapp" : "sms";
  const status = await deliver(channel, text, {
    to: patient?.phone || "", appointmentId: appointment.id, clinicId: clinic.id, ics: buildIcs(clinic, appointment),
  });
  addNotification({
    clinicId: clinic.id, appointmentId: appointment.id, channel, template, status,
    provider: PROVIDER === "rest" && WEBHOOK_URL ? "rest" : "mock",
    payload: { text, language, to: patient?.phone || "" },
  });
  if (patient?.email && process.env.RESEND_API_KEY) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.OTP_FROM_EMAIL || "MediBook <onboarding@resend.dev>",
        to: [patient.email],
        subject: `${clinic.name}: ${template} — ${appointment.id}`,
        text,
        attachments: [{ filename: "appointment.ics", content: Buffer.from(buildIcs(clinic, appointment)).toString("base64") }],
      }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    addNotification({
      clinicId: clinic.id, appointmentId: appointment.id, channel: "email", template,
      status: response?.ok ? "sent" : "failed", provider: "resend", payload: { to: patient.email },
    });
  }
}

export async function sendReminders(clinic: Clinic): Promise<{ scanned: number; sent: number }> {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const appointments = listAppointments(clinic.id).filter(
    (item) => item.date === tomorrow && item.status === "confirmed" && item.paymentStatus === "paid",
  );
  for (const appointment of appointments) await notifyAppointment(clinic, appointment, "reminder");
  return { scanned: appointments.length, sent: appointments.length };
}

export async function testNotification(clinic: Clinic, channel: "sms" | "whatsapp" | "email"): Promise<{ status: string; id: string }> {
  const id = `test-${randomUUID()}`;
  const status = await deliver(channel, `MediBook test notification for ${clinic.name}`, { to: clinic.phone, testId: id });
  const log = addNotification({
    clinicId: clinic.id, appointmentId: "", channel, template: "test", status,
    provider: PROVIDER, payload: { to: clinic.phone, testId: id },
  });
  return { status, id: log.id };
}
