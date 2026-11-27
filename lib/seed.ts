import { randomUUID } from "node:crypto";
import { hashPassword } from "./password";
import type { AiSettings, Clinic, ClinicPolicy, Doctor, FaqItem, Service, WidgetSettings } from "./types";

const now = () => new Date().toISOString();

function policy(): ClinicPolicy {
  return {
    cancellationHours: 4,
    refundDays: 7,
    rescheduleHours: 2,
    paymentMethods: ["upi", "card", "netbanking", "demo"],
    privacy:
      "We collect only the details needed to arrange your visit. Your data is used for appointment management and reminders, never sold. Request deletion at the clinic help desk.",
    terms:
      "Consultation fees are charged before confirmation. Cancellations more than 4 hours before the visit are refundable within 7 days.",
  };
}

function aiSettings(name: string): AiSettings {
  return {
    model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
    temperature: 0.2,
    maxMessages: 5,
    systemPrompt: `You are the booking assistant for ${name}. You may only book, change or cancel appointments via the provided tools. Never diagnose, prescribe, or give medical advice. Ask only for missing details. Show a summary before payment. Never say an appointment is confirmed before payment verification. Be warm, brief and inclusive.`,
    handoffEmail: process.env.HANDOFF_EMAIL || "",
    autoConfirmFree: true,
  };
}

function widget(name: string): WidgetSettings {
  return {
    title: `Book with ${name}`,
    subtitle: "Appointments in under a minute",
    position: "bottom-right",
    showBranding: true,
    quickReplies: ["Book an appointment", "Available slots", "Reschedule", "Cancel booking"],
  };
}

function faq(prefix: string): FaqItem[] {
  return [
    {
      id: `${prefix}-faq-1`,
      question: "How do I reschedule?",
      answer: "Tell the assistant your phone number and new preferred time. You can reschedule until 2 hours before the visit.",
      language: "en",
    },
    {
      id: `${prefix}-faq-2`,
      question: "Is payment required in advance?",
      answer: "Yes. The slot is held for 10 minutes while you pay. Your appointment is confirmed only after payment verification.",
      language: "en",
    },
    {
      id: `${prefix}-faq-3`,
      question: "નિમણૂક કેવી રીતે બદલીશ?",
      answer: "સહાયકને તમારો ફોન નંબર અને નવો સમય જણાવો. મુલાકાતના 2 કલાક પહેલા સુધી તમે સમય બદલી શકો છો.",
      language: "kn",
    },
    {
      id: `${prefix}-faq-4`,
      question: "अपॉइंटमेंट कैसे बदलें?",
      answer: "सहायक को अपना फ़ोन नंबर और नया समय बताएँ। आप मुलाकात से 2 घंटे पहले तक समय बदल सकते हैं।",
      language: "hi",
    },
  ];
}

interface SeedClinic {
  clinic: Clinic;
  doctors: Doctor[];
  services: Service[];
}

function buildClinic(
  id: string,
  slug: string,
  name: string,
  color: string,
  connector: Clinic["connectorId"],
  emergency: string,
  restBaseUrl = "",
  fhirBaseUrl = "",
): SeedClinic {
  const stamp = now();
  const clinic: Clinic = {
    id,
    slug,
    name,
    logoUrl: "",
    primaryColor: color,
    welcomeMessage: `Welcome to ${name}. I can help you find a doctor, book a visit, or change an existing appointment.`,
    languages: ["en", "kn", "hi"],
    timezone: "Asia/Kolkata",
    currency: "inr",
    address: `${name} Main Clinic, MG Road, Bengaluru`,
    phone: "+91 80 4500 1000",
    email: `hello@${slug}.example`,
    emergencyNumber: emergency,
    policy: policy(),
    faq: faq(id),
    aiSettings: aiSettings(name),
    widget: widget(name),
    paymentMode: "test",
    connectorId: connector,
    restBaseUrl,
    restTokenEnv: `${slug.toUpperCase()}_REST_TOKEN`,
    fhirBaseUrl,
    googleCalendarId: "",
    active: true,
    createdAt: stamp,
    updatedAt: stamp,
  };

  const doctorSpecs: Array<[string, string, string]> = [
    ["General Physician", "Dr. Ava Rao", "MBBS, MD"],
    ["Dermatology", "Dr. Meera Iyer", "MD, Dermatology"],
    ["Cardiology", "Dr. Arjun Nair", "DM, Cardiology"],
  ];

  const doctors: Doctor[] = doctorSpecs.map(([specialty, docName, title], index) => ({
    id: `${id}-doc-${index + 1}`,
    clinicId: id,
    name: docName,
    specialty,
    title,
    agentId: `${id}-agent-${index + 1}`,
    workingDays: index === 1 ? [1, 2, 4, 5, 6] : [1, 2, 3, 4, 5],
    startTime: index === 2 ? "09:00" : "08:30",
    endTime: index === 2 ? "17:00" : "18:00",
    slotMinutes: 30,
    lunchStart: "13:00",
    lunchEnd: "14:00",
    timezone: clinic.timezone,
    telehealth: index !== 2,
    active: true,
    connectorId: connector,
    externalId: "",
    createdAt: stamp,
    updatedAt: stamp,
  }));

  const serviceSpecs: Array<[string, string, number]> = [
    ["General consultation", "Routine consultation and follow-up", 49900],
    ["Skin consultation", "Skin, hair and nail concerns", 59900],
    ["Cardiology consultation", "Heart health review and ECG discussion", 89900],
  ];

  const services: Service[] = serviceSpecs.map(([name, description, fee], index) => ({
    id: `${id}-svc-${index + 1}`,
    clinicId: id,
    name,
    description,
    durationMinutes: index === 2 ? 45 : 30,
    feeCents: fee,
    currency: clinic.currency,
    active: true,
    createdAt: stamp,
    updatedAt: stamp,
  }));

  return { clinic, doctors, services };
}

export function buildSeed() {
  const seeds = [
    buildClinic("northstar-clinic", "northstar", "Northstar Multi-Speciality Clinic", "#ff7a1a", "mock", "112"),
    buildClinic(
      "lakeside-health",
      "lakeside",
      "Lakeside Family Health",
      "#0f9d8a",
      "rest",
      "102",
      process.env.LAKESIDE_REST_URL || "",
    ),
    buildClinic(
      "horizon-fhir",
      "horizon",
      "Horizon Care Network",
      "#5b6ee1",
      "fhir",
      "112",
      "",
      process.env.HORIZON_FHIR_URL || "",
    ),
  ];

  const passwordHash = hashPassword(process.env.SEED_ADMIN_PASSWORD || "Demo@12345");
  const stamp = now();
  const users = seeds.flatMap(({ clinic }) => [
    {
      id: `${clinic.id}-owner`,
      clinicId: clinic.id,
      email: `admin@${clinic.slug}.demo`,
      name: `${clinic.name} Owner`,
      passwordHash,
      role: "owner" as const,
      active: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
    {
      id: `${clinic.id}-staff`,
      clinicId: clinic.id,
      email: `staff@${clinic.slug}.demo`,
      name: `${clinic.name} Staff`,
      passwordHash,
      role: "staff" as const,
      active: true,
      createdAt: stamp,
      updatedAt: stamp,
    },
  ]);

  return { seeds, users };
}

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}
