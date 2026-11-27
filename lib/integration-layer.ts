import { addAudit, cancelAppointment, createConversation, createHold, expireHolds, getAppointment, getConversation, getDoctor, getPatientById, getService, listAppointments, listDoctors, listMessages, listServices, updateConversation, getVerification } from "./db";
import { getClinicConnector } from "./connectors";
import { createCheckout, refundAppointment } from "./payments";
import { hashVerificationToken, requestOtp } from "./otp";
import { emergencyReply } from "./safety";
import { dateLabel, timeLabel, formatMoney, upcomingDateKeys } from "./slots";
import { translate } from "./i18n";
import { normalizePhone } from "./db";
import { AppError } from "./errors";
import { rateLimit } from "./rate-limit";
import type { Appointment, BookingSummary, Clinic, Conversation, Lang, Patient, PaymentMethod, SlotSuggestion } from "./types";

export interface ToolContext {
  clinic: Clinic;
  conversationId: string;
  language: Lang;
  verificationToken?: string;
  ip?: string;
}

export interface ToolResult {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
  warning?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  { name: "get_catalog", description: "List clinic doctors and services with ids and fees.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "check_availability", description: "Find real open slots. Optionally filter by doctor, service, date or number of days.", parameters: { type: "object", properties: { doctorId: { type: "string" }, serviceId: { type: "string" }, date: { type: "string" }, days: { type: "number" } }, additionalProperties: false } },
  { name: "hold_slot", description: "Temporarily hold a specific slot for the verified patient.", parameters: { type: "object", properties: { doctorId: { type: "string" }, serviceId: { type: "string" }, date: { type: "string" }, time: { type: "string" } }, required: ["doctorId", "serviceId", "date", "time"], additionalProperties: false } },
  { name: "release_hold", description: "Release the held slot for this conversation.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "update_booking", description: "Change doctor, service, date, time or reason of the active booking.", parameters: { type: "object", properties: { appointmentId: { type: "string" }, doctorId: { type: "string" }, serviceId: { type: "string" }, date: { type: "string" }, time: { type: "string" }, reason: { type: "string" } }, required: ["appointmentId"], additionalProperties: false } },
  { name: "get_booking_summary", description: "Return the structured summary of a booking before payment.", parameters: { type: "object", properties: { appointmentId: { type: "string" } }, required: ["appointmentId"], additionalProperties: false } },
  { name: "request_payment", description: "Start sandbox payment for the held appointment.", parameters: { type: "object", properties: { appointmentId: { type: "string" }, method: { type: "string", enum: ["upi", "card", "netbanking", "demo"] } }, required: ["appointmentId"], additionalProperties: false } },
  { name: "cancel_booking", description: "Cancel the active appointment and apply the refund policy.", parameters: { type: "object", properties: { appointmentId: { type: "string" }, reason: { type: "string" } }, required: ["appointmentId"], additionalProperties: false } },
  { name: "get_my_appointments", description: "List the verified patient's appointment history.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "get_faq", description: "Answer a clinic policy or FAQ question.", parameters: { type: "object", properties: { question: { type: "string" } }, additionalProperties: false } },
  { name: "send_otp", description: "Send a verification code to the patient's mobile number.", parameters: { type: "object", properties: { phone: { type: "string" } }, required: ["phone"], additionalProperties: false } },
  { name: "set_language", description: "Switch conversation language to English, Kannada or Hindi.", parameters: { type: "object", properties: { language: { type: "string", enum: ["en", "kn", "hi"] } }, required: ["language"], additionalProperties: false } },
  { name: "handoff", description: "Escalate to a human clinic staff member when uncertain.", parameters: { type: "object", properties: { reason: { type: "string" } }, additionalProperties: false } },
  { name: "emergency", description: "Return emergency instructions; never book in an emergency.", parameters: { type: "object", properties: { reason: { type: "string" } }, additionalProperties: false } },
];

const TOOL_NAMES = new Set(TOOL_DEFINITIONS.map((tool) => tool.name));

function currentConversation(ctx: ToolContext): Conversation {
  const conversation = getConversation(ctx.clinic.id, ctx.conversationId);
  if (!conversation) throw new AppError("Conversation not found.", 404);
  return conversation;
}

function verifiedPatient(ctx: ToolContext): Patient | undefined {
  if (!ctx.verificationToken) return undefined;
  const verification = getVerification(ctx.clinic.id, hashVerificationToken(ctx.verificationToken));
  if (!verification || verification.used || !verification.patientId || new Date(verification.expiresAt).getTime() < Date.now()) return undefined;
  return getPatientById(ctx.clinic.id, verification.patientId);
}

function ownedAppointment(ctx: ToolContext, appointmentId?: string): Appointment | undefined {
  const conversation = currentConversation(ctx);
  const id = appointmentId || conversation.state.appointmentId;
  if (!id) return undefined;
  const appointment = getAppointment(ctx.clinic.id, id);
  if (!appointment) return undefined;
  if (conversation.state.patientId && appointment.patientId !== conversation.state.patientId) return undefined;
  return appointment;
}

export function bookingSummary(clinic: Clinic, appointment: Appointment): BookingSummary {
  return {
    appointmentId: appointment.id,
    doctorName: getDoctor(clinic.id, appointment.doctorId)?.name || appointment.doctorId,
    serviceName: getService(clinic.id, appointment.serviceId)?.name || appointment.serviceId,
    date: appointment.date, time: appointment.time, clinicName: clinic.name,
    patientName: getPatientById(clinic.id, appointment.patientId)?.name || "Patient",
    phone: getPatientById(clinic.id, appointment.patientId)?.phone || "",
    amountCents: appointment.amountCents, currency: appointment.currency,
    paymentStatus: appointment.paymentStatus, status: appointment.status,
    holdExpiresAt: appointment.holdExpiresAt, language: appointment.language,
  };
}

function fail(error: unknown): ToolResult {
  return { ok: false, error: error instanceof Error ? error.message : "Tool call failed." };
}

export async function executeTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  if (!TOOL_NAMES.has(name)) return { ok: false, error: `Tool ${name} is not allowed.` };
  const limit = rateLimit(`tool:${ctx.conversationId}`, 60, 600_000);
  if (!limit.allowed) return { ok: false, error: "Too many booking actions. Please try again shortly." };

  try {
    const result = await runTool(name, args, ctx);
    addAudit({
      clinicId: ctx.clinic.id, actorType: "ai", actorId: ctx.conversationId, action: `tool.${name}`,
      entityType: "conversation", entityId: ctx.conversationId,
      metadata: { ok: result.ok, args: Object.keys(args), warning: result.warning || "" }, ip: ctx.ip || "",
    });
    return result;
  } catch (error) {
    addAudit({
      clinicId: ctx.clinic.id, actorType: "ai", actorId: ctx.conversationId, action: `tool.${name}.failed`,
      entityType: "conversation", entityId: ctx.conversationId, metadata: { error: String((error as Error).message).slice(0, 200) }, ip: ctx.ip || "",
    });
    return fail(error);
  }
}

async function runTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const clinic = ctx.clinic;
  const conversation = currentConversation(ctx);

  switch (name) {
    case "get_catalog": {
      return {
        ok: true,
        data: {
          clinic: { id: clinic.id, name: clinic.name, currency: clinic.currency, connector: clinic.connectorId },
          doctors: listDoctors(clinic.id).map(({ id, name: doctorName, specialty, workingDays, startTime, endTime }) => ({ id, name: doctorName, specialty, workingDays, startTime, endTime })),
          services: listServices(clinic.id).map(({ id, name: serviceName, feeCents, currency, durationMinutes }) => ({ id, name: serviceName, feeCents, currency, durationMinutes })),
        },
      };
    }
    case "check_availability": {
      expireHolds(clinic.id);
      const days = Math.min(21, Math.max(1, Number(args.days) || 7));
      const dates = args.date ? [String(args.date)] : upcomingDateKeys(days);
      const doctors = args.doctorId ? [getDoctor(clinic.id, String(args.doctorId))].filter(Boolean) : listDoctors(clinic.id);
      const suggestions: SlotSuggestion[] = [];
      for (const date of dates) {
        for (const doctor of doctors) {
          if (!doctor || !doctor.id) continue;
          const service = args.serviceId ? getService(clinic.id, String(args.serviceId)) : listServices(clinic.id, doctor.id)[0];
          if (!service) continue;
          const slots = await getClinicConnector(clinic).getAvailability({ clinic, doctor }, date);
          for (const time of slots.slots.slice(0, 4)) {
            suggestions.push({ doctorId: doctor.id, doctorName: doctor.name, serviceId: service.id, date, time });
          }
        }
      }
      return { ok: true, data: { suggestions: suggestions.slice(0, 24), warning: suggestions.length ? "" : translate(ctx.language, "slots.none") } };
    }
    case "hold_slot": {
      const patient = verifiedPatient(ctx);
      if (!patient) return { ok: false, error: "Verify the patient's phone number with OTP before holding a slot." };
      const doctorId = String(args.doctorId || conversation.state.doctorId || "");
      const serviceId = String(args.serviceId || conversation.state.serviceId || "");
      const date = String(args.date || conversation.state.date || "");
      const time = String(args.time || conversation.state.time || "");
      const reason = String(args.reason || conversation.state.reason || "Consultation");
      const appointment = createHold({
        clinicId: clinic.id, patientId: patient.id, doctorId, serviceId, date, time, reason,
        urgency: "routine", language: ctx.language, safetyFlags: [], source: "widget",
        handoffNote: conversation.state.handoff ? "Human handoff requested." : undefined,
      });
      const connector = getClinicConnector(clinic);
      const holdResult = await connector.hold({ clinic, appointment }, { date, time });
      const next: Conversation["state"] = {
        ...conversation.state, doctorId, serviceId, date, time, appointmentId: appointment.id,
        patientId: patient.id, messagesSinceHold: 0, summaryShown: false,
      };
      updateConversation(clinic.id, conversation.id, { state: next, patientId: patient.id, language: ctx.language });
      return {
        ok: true,
        warning: holdResult.warning,
        data: { summary: bookingSummary(clinic, appointment), holdExpiresAt: appointment.holdExpiresAt, connector: { id: connector.id, simulated: holdResult.simulated } },
      };
    }
    case "release_hold": {
      const appointment = ownedAppointment(ctx);
      if (!appointment || appointment.status !== "held") return { ok: true, data: { released: false } };
      const connector = getClinicConnector(clinic);
      await connector.releaseHold({ clinic, appointment }, appointment.externalAppointmentId || appointment.id);
      cancelAppointment(clinic.id, appointment.id, "hold_released");
      updateConversation(clinic.id, conversation.id, { state: { ...conversation.state, appointmentId: undefined, holdId: undefined, summaryShown: false } });
      return { ok: true, data: { released: true } };
    }
    case "update_booking": {
      const appointment = ownedAppointment(ctx, String(args.appointmentId || ""));
      if (!appointment) return { ok: false, error: "No booking found for this conversation." };
      if (["cancelled", "completed"].includes(appointment.status)) return { ok: false, error: "That appointment cannot be changed." };
      const doctorId = String(args.doctorId || appointment.doctorId);
      const serviceId = String(args.serviceId || appointment.serviceId);
      const date = String(args.date || appointment.date);
      const time = String(args.time || appointment.time);
      const changed = await runTool("hold_slot", { doctorId, serviceId, date, time, reason: String(args.reason || appointment.reason) }, ctx);
      if (!changed.ok) return changed;
      cancelAppointment(clinic.id, appointment.id, "rescheduled");
      const updatedId = String((changed.data?.summary as BookingSummary)?.appointmentId || "");
      const updated = getAppointment(clinic.id, updatedId)!;
      await getClinicConnector(clinic).rescheduleAppointment({ clinic }, updated);
      return { ok: true, data: { summary: bookingSummary(clinic, updated), replacedAppointmentId: appointment.id } };
    }
    case "get_booking_summary": {
      const appointment = ownedAppointment(ctx, String(args.appointmentId || ""));
      if (!appointment) return { ok: false, error: "No booking found for this conversation." };
      updateConversation(clinic.id, conversation.id, { state: { ...conversation.state, summaryShown: true } });
      return { ok: true, data: { summary: bookingSummary(clinic, appointment) } };
    }
    case "request_payment": {
      const appointment = ownedAppointment(ctx, String(args.appointmentId || ""));
      if (!appointment) return { ok: false, error: "Hold a slot before payment." };
      if (appointment.status === "confirmed") return { ok: true, data: { paid: true, summary: bookingSummary(clinic, appointment) } };
      const method = (["upi", "card", "netbanking", "demo"].includes(String(args.method)) ? String(args.method) : "upi") as PaymentMethod;
      const checkout = await createCheckout(clinic, appointment, method);
      return { ok: true, data: { ...checkout, summary: bookingSummary(clinic, getAppointment(clinic.id, appointment.id)!) } };
    }
    case "cancel_booking": {
      const appointment = ownedAppointment(ctx, String(args.appointmentId || ""));
      if (!appointment) return { ok: false, error: "No booking found for this conversation." };
      const reason = String(args.reason || "cancelled_by_patient");
      const cancelled = cancelAppointment(clinic.id, appointment.id, reason);
      await getClinicConnector(clinic).cancelAppointment({ clinic }, cancelled);
      let refundWarning = "";
      if (cancelled.paymentStatus === "paid") {
        try {
          await refundAppointment(clinic, appointment.id, reason, "patient");
        } catch (error) {
          refundWarning = (error as Error).message;
        }
      }
      updateConversation(clinic.id, conversation.id, { state: { ...conversation.state, appointmentId: undefined, summaryShown: false } });
      return { ok: true, warning: refundWarning || undefined, data: { cancelled: true, appointmentId: appointment.id } };
    }
    case "get_my_appointments": {
      const patient = verifiedPatient(ctx);
      if (!patient) return { ok: false, error: "Verify your phone number first." };
      const appointments = listAppointments(clinic.id, patient.id).slice(0, 10);
      return { ok: true, data: { patient: { name: patient.name, phone: patient.phone, returning: true }, appointments: appointments.map((item) => bookingSummary(clinic, item)) } };
    }
    case "get_faq": {
      const question = String(args.question || "").toLowerCase();
      const matches = clinic.faq.filter((item) => `${item.question} ${item.answer}`.toLowerCase().includes(question));
      return {
        ok: true,
        data: {
          faq: (matches.length ? matches : clinic.faq).slice(0, 5),
          policy: { cancellationHours: clinic.policy.cancellationHours, refundDays: clinic.policy.refundDays, privacy: clinic.policy.privacy, terms: clinic.policy.terms },
        },
      };
    }
    case "send_otp": {
      const phone = String(args.phone || "");
      const result = await requestOtp(clinic, phone);
      return { ok: true, data: result, warning: result.warning };
    }
    case "set_language": {
      const language = (["en", "kn", "hi"].includes(String(args.language)) ? String(args.language) : "en") as Lang;
      updateConversation(clinic.id, conversation.id, { language });
      return { ok: true, data: { language } };
    }
    case "handoff": {
      const state = { ...conversation.state, handoff: true };
      updateConversation(clinic.id, conversation.id, { state });
      addAudit({ clinicId: clinic.id, actorType: "ai", actorId: conversation.id, action: "handoff.requested", entityType: "conversation", entityId: conversation.id, metadata: { reason: String(args.reason || "uncertain") } });
      return { ok: true, data: { handoff: true, contact: clinic.phone, email: clinic.email } };
    }
    case "emergency": {
      return { ok: true, data: { emergency: true, message: emergencyReply(ctx.language, clinic, [String(args.reason || "")]), number: clinic.emergencyNumber } };
    }
    default:
      return { ok: false, error: "Unknown tool." };
  }
}

export function conversationHistory(ctx: ToolContext) {
  return listMessages(ctx.clinic.id, ctx.conversationId);
}

export function ensureConversation(clinic: Clinic, id: string | undefined, language: Lang) {
  if (id) {
    const existing = getConversation(clinic.id, id);
    if (existing) return existing;
  }
  return createConversation(clinic.id, language);
}

export function formatSummaryForChat(summary: BookingSummary, language: Lang): string {
  return [
    translate(language, "chat.summary"),
    `${translate(language, "summary.doctor")}: ${summary.doctorName}`,
    `${translate(language, "summary.service")}: ${summary.serviceName}`,
    `${translate(language, "summary.date")}: ${dateLabel(summary.date, language)}, ${timeLabel(summary.time, language)}`,
    `${translate(language, "summary.clinic")}: ${summary.clinicName}`,
    `${translate(language, "summary.fee")}: ${formatMoney(summary.amountCents, summary.currency, language)}`,
    translate(language, "chat.confirmNotice"),
  ].join("\n");
}

export { normalizePhone };
