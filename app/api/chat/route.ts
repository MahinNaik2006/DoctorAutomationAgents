import { NextResponse } from "next/server";
import { apiError, optionalString, readJson, requireString } from "@/lib/api";
import { enforceRateLimit } from "@/lib/rate-limit";
import { resolveClinic } from "@/lib/tenant";
import { addMessage, getAppointment, getConversation, getVerification, listMessages, updateConversation } from "@/lib/db";
import { hashVerificationToken } from "@/lib/otp";
import { normalizeLang, translate } from "@/lib/i18n";
import { bookingSummary, ensureConversation, executeTool, formatSummaryForChat, type ToolContext } from "@/lib/integration-layer";
import { runAssistant } from "@/lib/ai";
import { AppError } from "@/lib/errors";
import type { BookingSummary, ChatResponse, Lang } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "chat", 25, 60_000);
    const body = await readJson(request);
    const clinic = resolveClinic(request);
    const requestedLanguage = normalizeLang(body.language || request.headers.get("x-medibook-language") || request.headers.get("accept-language"));
    let conversation = ensureConversation(clinic, optionalString(body.conversationId, 100) || undefined, requestedLanguage);
    const language: Lang = conversation.language || requestedLanguage;
    const token = optionalString(body.verificationToken, 200);
    const context: ToolContext = {
      clinic, conversationId: conversation.id, language,
      verificationToken: token || undefined,
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "",
    };

    if (token) {
      const verification = getVerification(clinic.id, hashVerificationToken(token));
      if (!verification || verification.used || new Date(verification.expiresAt).getTime() < Date.now()) {
        throw new AppError("Verification expired. Please verify your number again.", 401, "verification_expired");
      }
      if (verification.patientId && verification.patientId !== conversation.state.patientId) {
        conversation = updateConversation(clinic.id, conversation.id, { patientId: verification.patientId, language });
      }
    }

    const patient = body.patient && typeof body.patient === "object" ? (body.patient as Record<string, unknown>) : undefined;
    if (patient) {
      const state = {
        ...conversation.state,
        name: optionalString(patient.name, 120) || conversation.state.name,
        phone: optionalString(patient.phone, 20) || conversation.state.phone,
        email: optionalString(patient.email, 200) || conversation.state.email,
        reason: optionalString(patient.reason, 500) || conversation.state.reason,
      };
      conversation = updateConversation(clinic.id, conversation.id, { state });
    }

    const message = body.message ? requireString(body.message, "message", 2000) : "";
    if (message) addMessage(clinic.id, conversation.id, "user", message);

    let reply = "";
    let intent = optionalString(body.intent, 30) || "chat";
    let emergency = false;
    let handoff = false;
    let usedFallback = true;
    let warning: string | undefined;
    let otp: ChatResponse["otp"];
    let checkoutUrl: string | undefined;
    let paymentMode: ChatResponse["paymentMode"];
    const toolsUsed: string[] = [];

    if (patient?.consent === true && !token && conversation.state.phone) {
      const otpResult = await executeTool("send_otp", { phone: conversation.state.phone }, context);
      toolsUsed.push("send_otp");
      if (otpResult.ok) {
        otp = {
          challengeId: String(otpResult.data?.challengeId || ""),
          devCode: otpResult.data?.devCode ? String(otpResult.data.devCode) : undefined,
          warning: otpResult.warning,
        };
        reply = `${otpResult.data?.warning || ""} Enter the 6-digit code to verify your number.`.trim();
        intent = "otp";
      } else {
        reply = otpResult.error || "Could not send the verification code.";
      }
    } else {
      const explicit = String(body.intent || "");
      const selection = body.selection && typeof body.selection === "object" ? (body.selection as Record<string, unknown>) : undefined;
      let toolResult: Awaited<ReturnType<typeof executeTool>> | undefined;

      if (explicit === "hold" && selection) {
        toolResult = await executeTool("hold_slot", {
          doctorId: optionalString(selection.doctorId, 100), serviceId: optionalString(selection.serviceId, 100),
          date: optionalString(selection.date, 10), time: optionalString(selection.time, 5),
          reason: conversation.state.reason || "Consultation",
        }, context);
        toolsUsed.push("hold_slot");
      } else if (explicit === "pay" && (optionalString(body.appointmentId, 100) || conversation.state.appointmentId)) {
        toolResult = await executeTool("request_payment", {
          appointmentId: optionalString(body.appointmentId, 100) || conversation.state.appointmentId,
          method: optionalString(body.method, 20) || "upi",
        }, context);
        toolsUsed.push("request_payment");
      } else if (explicit === "cancel") {
        toolResult = await executeTool("cancel_booking", { appointmentId: optionalString(body.appointmentId, 100) || conversation.state.appointmentId, reason: message || "cancelled_by_patient" }, context);
        toolsUsed.push("cancel_booking");
      } else if (explicit === "reschedule" && selection) {
        toolResult = await executeTool("update_booking", {
          appointmentId: optionalString(body.appointmentId, 100) || conversation.state.appointmentId,
          doctorId: optionalString(selection.doctorId, 100), serviceId: optionalString(selection.serviceId, 100),
          date: optionalString(selection.date, 10), time: optionalString(selection.time, 5),
        }, context);
        toolsUsed.push("update_booking");
      }

      if (toolResult) {
        if (!toolResult.ok) {
          reply = toolResult.error || "That action could not be completed.";
        } else {
          const summary = toolResult.data?.summary as BookingSummary | undefined;
          reply = summary ? formatSummaryForChat(summary, language) : replyFromAction(explicit, language);
          checkoutUrl = toolResult.data?.checkoutUrl ? String(toolResult.data.checkoutUrl) : undefined;
          paymentMode = toolResult.data?.mode as ChatResponse["paymentMode"];
          warning = toolResult.warning;
          if (toolResult.data?.paid) reply = `${translate(language, "chat.paid")}\n${reply}`;
        }
        intent = explicit;
      } else {
        const assistant = await runAssistant({ clinic, conversation, message, language, context, history: listMessages(clinic.id, conversation.id).slice(0, -1) });
        reply = assistant.reply;
        intent = assistant.intent;
        emergency = assistant.emergency;
        handoff = assistant.handoff;
        usedFallback = assistant.usedFallback;
        warning = assistant.warning;
        toolsUsed.push(...assistant.toolsUsed);
      }
    }

    const fresh = getConversation(clinic.id, conversation.id)!;
    const appointment = fresh.state.appointmentId ? getAppointment(clinic.id, fresh.state.appointmentId) : undefined;
    let summary: BookingSummary | undefined;
    if (appointment && toolsUsed.some((tool) => ["hold_slot", "update_booking", "get_booking_summary", "request_payment"].includes(tool))) {
      summary = bookingSummary(clinic, appointment);
      if (!reply.includes(summary.appointmentId)) reply = `${reply}\n${formatSummaryForChat(summary, language)}`;
    }
    addMessage(clinic.id, conversation.id, "assistant", reply);

    const response: ChatResponse = {
      conversationId: conversation.id, language, reply, intent,
      missing: [], suggestions: [], summary, checkoutUrl, paymentMode, otp,
      holdExpiresAt: summary?.holdExpiresAt,
      urgent: emergency, emergency, handoff, usedFallback, warning,
      history: listMessages(clinic.id, conversation.id),
    };
    return NextResponse.json(response);
  } catch (error) {
    return apiError(error);
  }
}

function replyFromAction(action: string, language: Lang): string {
  if (action === "cancel") return translate(language, "chat.cancelled");
  if (action === "pay") return translate(language, "chat.pay");
  return translate(language, "chat.confirmed");
}
