import { getAgentApiKeyForClinic } from "./agents";
import { translate, detectLanguage } from "./i18n";
import { analyzeSafety, emergencyReply, guardReply } from "./safety";
import { listDoctors, listServices, updateConversation } from "./db";
import { dateLabel, timeLabel, upcomingDateKeys } from "./slots";
import { TOOL_DEFINITIONS, executeTool, formatSummaryForChat, type ToolContext, type ToolResult } from "./integration-layer";
import type { BookingSummary, Clinic, Conversation, Lang, SlotSuggestion } from "./types";

export interface AssistantInput {
  clinic: Clinic;
  conversation: Conversation;
  message: string;
  language: Lang;
  context: ToolContext;
  history: Array<{ role: "user" | "assistant"; content: string }>;
}

export interface AssistantResult {
  reply: string;
  intent: string;
  emergency: boolean;
  handoff: boolean;
  usedFallback: boolean;
  warning?: string;
  toolsUsed: string[];
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  somavara: 1, mangalavara: 2, budhavara: 3, guruvara: 4, shukravara: 5, shanivara: 6,
  ಸೋಮವಾರ: 1, ಮಂಗಳವಾರ: 2, ಬುಧವಾರ: 3, ಗುರುವಾರ: 4, ಶುಕ್ರವಾರ: 5, ಶನಿವಾರ: 6,
  somvar: 1, mangalvar: 2, budhvar: 3, guruvar: 4, shukravar: 5, shanivar: 6,
};

function parseDate(text: string): string {
  const lower = text.toLowerCase();
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const short = text.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (short) {
    const year = short[3] ? (short[3].length === 2 ? `20${short[3]}` : short[3]) : new Date().getFullYear().toString();
    return `${year}-${short[1].padStart(2, "0")}-${short[2].padStart(2, "0")}`;
  }
  const today = new Date();
  if (/\b(today|ಇಂದು|आज)\b/.test(lower)) return today.toISOString().slice(0, 10);
  if (/\b(tomorrow|ನಾಳೆ|कल)\b/.test(lower)) return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  if (/\b(day after tomorrow|ಪರ್ಯ|,ಪರ್ಯ|परसों)\b/.test(lower)) return new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const next = /\bnext\s+(\w+)/.exec(lower);
  if (next && WEEKDAYS[next[1]] !== undefined) return upcomingDateKeys(14).find((key) => new Date(`${key}T12:00:00`).getDay() === WEEKDAYS[next[1]]) || "";
  for (const [word, day] of Object.entries(WEEKDAYS)) {
    if (lower.includes(word)) return upcomingDateKeys(10).find((key) => new Date(`${key}T12:00:00`).getDay() === day) || "";
  }
  return "";
}

function normalizeRequestedLanguage(value: string): Lang {
  const lower = value.toLowerCase();
  if (lower.startsWith("kn") || lower.includes("kannada") || lower.includes("kn")) return "kn";
  if (lower.startsWith("hi") || lower.includes("hindi")) return "hi";
  return "en";
}

function parseTime(text: string): string {
  const cleaned = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, " ");
  const match = cleaned.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (match) {
    let hours = Number(match[1]);
    const minutes = match[2] || "00";
    if (match[3] && hours < 12) hours += match[3].toLowerCase() === "pm" ? 12 : 0;
    if (hours >= 0 && hours <= 23) return `${String(hours).padStart(2, "0")}:${minutes}`;
  }
  if (/\b(morning|ಬೆಳಿಗ್ಗೆ|सुबह)\b/i.test(text)) return "09:30";
  if (/\b(afternoon|ಮಧ್ಯಾಹ್ನ|दोपहर)\b/i.test(text)) return "14:00";
  if (/\b(evening|ಸಂಜೆ|शाम)\b/i.test(text)) return "17:00";
  return "";
}

function extractPhone(text: string): string {
  const match = text.match(/(?:\+?91[\s-]?)?([6-9]\d{9})/);
  return match ? match[1] : "";
}

function extractEmail(text: string): string {
  return text.match(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i)?.[0] || "";
}

function extractName(text: string): string {
  const match = text.match(/(?:my name is|i am|i'm|this is|ನನ್ನ ಹೆಸರು|मेरा नाम)\s+([A-Za-z\u0C80-\u0CFF\u0900-\u097F][\w\u0C80-\u0CFF\u0900-\u097F .'-]{1,40})/i);
  return match ? match[1].trim().replace(/[.,]$/, "") : "";
}

function intentOf(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(cancel|radius|ರದ್ದು|रद्द|remove my appointment)\b/.test(lower)) return "cancel";
  if (/\b(reschedul|change|move|postpone|ಬದಲಾಯಿಸ|बदल|दूसरे दिन)\b/.test(lower)) return "reschedule";
  if (/\b(available|slots|openings|free|ಸ್ಲಾಟ|स्लॉट|उपलब्ध)\b/.test(lower)) return "availability";
  if (/\b(policy|refund|faq|question|how do i|ನೀತಿ|नीति|कैसे)\b/.test(lower)) return "faq";
  if (/\b(handoff|human|staff|person|ಸಿಬ್ಬಂದಿ|स्टाफ|इंसान)\b/.test(lower)) return "handoff";
  if (/\b(book|appointment|schedule|visit|doctor|ಅಪಾಯಿಂಟ್ಮೆಂಟ್|अपॉइंटमेंट|बुक)\b/.test(lower)) return "book";
  return "chat";
}

async function callTools(
  calls: Array<{ name: string; args: Record<string, unknown> }>,
  ctx: ToolContext,
): Promise<{ results: Array<ToolResult & { name: string }>; summary?: BookingSummary }> {
  const results: Array<ToolResult & { name: string }> = [];
  let summary: BookingSummary | undefined;
  for (const call of calls) {
    const result = await executeTool(call.name, call.args || {}, ctx);
    results.push({ ...result, name: call.name });
    if (result.data?.summary) summary = result.data.summary as BookingSummary;
  }
  return { results, summary };
}

function suggestionsText(suggestions: SlotSuggestion[], language: Lang): string {
  if (!suggestions.length) return translate(language, "slots.none");
  return suggestions.slice(0, 3).map((slot) => `${slot.doctorName} — ${dateLabel(slot.date, language)} ${timeLabel(slot.time, language)}`).join("\n");
}

async function deterministic(input: AssistantInput, warning?: string): Promise<AssistantResult> {
  const { clinic, conversation, message, language, context } = input;
  const intent = intentOf(message);
  const toolsUsed: string[] = [];
  const detected = detectLanguage(message);
  const explicit = message.match(/\b(?:switch|change|use)\s+(?:to\s+|language\s+)?(english|kannada|hindi|kn|hi|en)\b/i);
  const explicitLang = explicit ? normalizeRequestedLanguage(explicit[1]) : undefined;
  const targetLanguage = explicitLang || (detected !== "en" ? detected : undefined);
  if (targetLanguage && targetLanguage !== language) {
    await executeTool("set_language", { language: targetLanguage }, context);
    toolsUsed.push("set_language");
  }

  if (intent === "faq") {
    const result = await executeTool("get_faq", { question: message }, context);
    toolsUsed.push("get_faq");
    const faq = (result.data?.faq as Array<{ question: string; answer: string }> | undefined) || [];
    const reply = faq.length
      ? faq.map((item) => `${item.question} — ${item.answer}`).join("\n")
      : `${clinic.policy.privacy} ${clinic.policy.terms}`;
    return { reply, intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
  }

  if (intent === "handoff") {
    await executeTool("handoff", { reason: message }, context);
    toolsUsed.push("handoff");
    return {
      reply: `${translate(language, "chat.handoff")}. ${clinic.phone} / ${clinic.email}`,
      intent, emergency: false, handoff: true, usedFallback: true, warning, toolsUsed,
    };
  }

  const verificationResult = await executeTool("get_my_appointments", {}, context);
  toolsUsed.push("get_my_appointments");
  const hasVerification = verificationResult.ok;
  const appointments = (verificationResult.data?.appointments as BookingSummary[] | undefined) || [];
  const hasActiveHold = Boolean(conversation.state.appointmentId || appointments.some((item) => item.status === "held" || item.status === "awaiting_payment"));

  if (intent === "cancel" && hasActiveHold) {
    const appointmentId = conversation.state.appointmentId || appointments.find((item) => item.status !== "cancelled")?.appointmentId;
    const result = await executeTool("cancel_booking", { appointmentId, reason: "cancelled_by_patient" }, context);
    toolsUsed.push("cancel_booking");
    if (!result.ok) return { reply: result.error || translate(language, "errors.generic"), intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
    return {
      reply: `${translate(language, "chat.cancelled")} ${result.warning || ""}`.trim(),
      intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed,
    };
  }

  if (intent === "reschedule" && hasActiveHold) {
    const date = parseDate(message);
    const time = parseTime(message);
    const appointmentId = conversation.state.appointmentId || appointments.find((item) => item.status !== "cancelled")?.appointmentId;
    if (!date || !time) {
      return { reply: `${translate(language, "slots.date")} aur ${translate(language, "slots.time")} batayen / ದಿನಾಂಕ ಮತ್ತು ಸಮಯ ಹೇಳಿ / Tell me the date and time.`, intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
    }
    const result = await executeTool("update_booking", { appointmentId, date, time }, context);
    toolsUsed.push("update_booking");
    if (!result.ok) return { reply: result.error || translate(language, "errors.slotTaken"), intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
    const summary = result.data?.summary as BookingSummary;
    return { reply: formatSummaryForChat(summary, language), intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
  }

  const phone = extractPhone(message);
  const email = extractEmail(message);
  const name = extractName(message);
  const date = parseDate(message);
  const time = parseTime(message);
  const mentionsDoctor = intent === "book" || intent === "availability" || Boolean(date || time);

  if (!hasVerification && (phone || name || email)) {
    updateConversation(clinic.id, conversation.id, {
      state: {
        ...conversation.state,
        phone: phone || conversation.state.phone,
        name: name || conversation.state.name,
        email: email || conversation.state.email,
      },
    });
    const missing: string[] = [];
    if (!name) missing.push(translate(language, "patient.name"));
    if (!email) missing.push(translate(language, "patient.email"));
    await executeTool("send_otp", { phone: phone || conversation.state.phone || "" }, context);
    toolsUsed.push("send_otp");
    const reply = `${translate(language, "otp.body")} ${missing.length ? `Also share: ${missing.join(", ")}.` : ""}`;
    return { reply, intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
  }

  if (intent === "availability" || (mentionsDoctor && !hasActiveHold && !time)) {
    const doctorId = matchDoctor(clinic, message);
    const serviceId = matchService(clinic, message);
    const result = await executeTool("check_availability", { doctorId, serviceId, date, days: date ? 1 : 5 }, context);
    toolsUsed.push("check_availability");
    const suggestions = (result.data?.suggestions as SlotSuggestion[] | undefined) || [];
    const reply = `${translate(language, "chat.slots")}:\n${suggestionsText(suggestions, language)}`;
    return { reply, intent: "availability", emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
  }

  if (hasVerification && (date || time || mentionsDoctor) && !hasActiveHold) {
    const doctorId = matchDoctor(clinic, message) || conversation.state.doctorId || "";
    const serviceId = matchService(clinic, message) || conversation.state.serviceId || "";
    const availability = await executeTool("check_availability", { doctorId, serviceId, date: date || conversation.state.date || "", days: date ? 1 : 5 }, context);
    toolsUsed.push("check_availability");
    const suggestions = (availability.data?.suggestions as SlotSuggestion[] | undefined) || [];
    const chosenTime = time || conversation.state.time || suggestions[0]?.time || "";
    const chosenDate = date || conversation.state.date || suggestions[0]?.date || "";
    const chosenDoctor = doctorId || suggestions[0]?.doctorId || "";
    const chosenService = serviceId || suggestions[0]?.serviceId || "";
    if (!chosenDate || !chosenTime || !chosenDoctor || !chosenService) {
      return { reply: suggestionsText(suggestions, language), intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
    }
    const hold = await executeTool("hold_slot", { doctorId: chosenDoctor, serviceId: chosenService, date: chosenDate, time: chosenTime }, context);
    toolsUsed.push("hold_slot");
    if (!hold.ok) {
      return { reply: `${hold.error}\n${suggestionsText(suggestions, language)}`, intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
    }
    const summary = hold.data?.summary as BookingSummary;
    return {
      reply: formatSummaryForChat(summary, language), intent: "book", emergency: false, handoff: false,
      usedFallback: true, warning: hold.warning, toolsUsed,
    };
  }

  const welcome = clinic.welcomeMessage || translate(language, "chat.welcome");
  const prompt = hasVerification
    ? `${welcome}\n${translate(language, "chat.slots")}: ${suggestionsFromCatalog(clinic, language)}`
    : `${welcome}\n${translate(language, "patient.name")}, ${translate(language, "patient.phone")} — ${translate(language, "patient.consent")}`;
  return { reply: prompt, intent, emergency: false, handoff: false, usedFallback: true, warning, toolsUsed };
}

function matchDoctor(clinic: Clinic, text: string): string {
  const lower = text.toLowerCase();
  const doctors = clinic.id ? listDoctors(clinic.id) : [];
  for (const doctor of doctors) {
    if (lower.includes(doctor.name.toLowerCase()) || lower.includes(doctor.specialty.toLowerCase())) return doctor.id;
  }
  return "";
}

function matchService(clinic: Clinic, text: string): string {
  const lower = text.toLowerCase();
  const services = listServices(clinic.id);
  for (const service of services) {
    if (lower.includes(service.name.toLowerCase())) return service.id;
  }
  return "";
}

function suggestionsFromCatalog(clinic: Clinic, language: Lang): string {
  return listDoctors(clinic.id).map((doctor) => `${doctor.name} (${doctor.specialty})`).join(", ") || translate(language, "slots.none");
}

export async function runAssistant(input: AssistantInput): Promise<AssistantResult> {
  const { clinic, message, language } = input;
  const safety = analyzeSafety(message);
  if (safety.emergency) {
    return {
      reply: emergencyReply(language, clinic, safety.flags), intent: "emergency", emergency: true,
      handoff: false, usedFallback: true, toolsUsed: [],
    };
  }
  const apiKey = getAgentApiKeyForClinic(clinic);
  if (!apiKey) {
    return deterministic(input, "Demo mode: AI API key is not configured; deterministic booking planner is active.");
  }
  try {
    const result = await llmRun(input, apiKey, safety.flags);
    return result;
  } catch (error) {
    return deterministic(input, `AI provider unavailable, safe demo planner used: ${(error as Error).message.slice(0, 100)}`);
  }
}

async function llmRun(input: AssistantInput, apiKey: string, flags: string[]): Promise<AssistantResult> {
  const { clinic, conversation, message, language, context, history } = input;
  const toolsUsed: string[] = [];
  const messages: Array<Record<string, unknown>> = [
    {
      role: "system",
      content: `${clinic.aiSettings.systemPrompt}\nLanguage: ${language}. Clinic: ${clinic.name}. Emergency number: ${clinic.emergencyNumber}. Safety flags: ${flags.join(", ") || "none"}.\nNever diagnose or prescribe. Never confirm before payment. Keep replies under 4 sentences. Ask only for missing details. Use tools for all availability and booking actions.`,
    },
    ...history.slice(-8).map((item) => ({ role: item.role, content: item.content })),
    { role: "user", content: message },
  ];
  let reply = "";
  let summary: BookingSummary | undefined;
  for (let round = 0; round < 4; round += 1) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: clinic.aiSettings.model || "gpt-4.1-mini",
        temperature: clinic.aiSettings.temperature ?? 0.2,
        tools: TOOL_DEFINITIONS.map((tool) => ({ type: "function", function: tool })),
        tool_choice: "auto",
        messages,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`AI provider returned ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> } }>;
    };
    const assistantMessage = payload.choices?.[0]?.message;
    if (!assistantMessage) throw new Error("AI returned an empty response");
    const calls = assistantMessage.tool_calls || [];
    if (calls.length === 0) {
      reply = assistantMessage.content || "";
      break;
    }
    messages.push({ role: "assistant", content: assistantMessage.content || "", tool_calls: calls });
    const parsed = calls.map((call) => {
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>; } catch { args = {}; }
      return { name: call.function.name, args };
    });
    const outcome = await callTools(parsed, context);
    toolsUsed.push(...outcome.results.map((result) => result.name));
    if (outcome.summary) summary = outcome.summary;
    for (const call of calls) {
      const result = outcome.results.find((item) => item.name === call.function.name);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result || { ok: false, error: "Tool failed" }) });
    }
  }
  if (!reply) reply = summary ? formatSummaryForChat(summary, language) : translate(language, "errors.generic");
  const analysis = analyzeSafety(message);
  return {
    reply: guardReply(reply, language, clinic, analysis),
    intent: toolsUsed.includes("hold_slot") ? "book" : toolsUsed[0] || "chat",
    emergency: false, handoff: conversation.state.handoff, usedFallback: false, toolsUsed,
  };
}
