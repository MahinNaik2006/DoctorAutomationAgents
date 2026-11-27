export type Lang = "en" | "kn" | "hi";
export type Role = "owner" | "admin" | "staff";
export type Urgency = "routine" | "urgent" | "emergency";
export type ConnectorId = "mock" | "rest" | "google" | "fhir";
export type AppointmentStatus = "held" | "awaiting_payment" | "confirmed" | "cancelled" | "completed";
export type PaymentStatus = "unpaid" | "pending" | "paid" | "failed" | "refunded";
export type PaymentProvider = "stripe" | "demo";
export type PaymentMethod = "upi" | "card" | "netbanking" | "demo";

export interface Clinic {
  id: string;
  slug: string;
  name: string;
  logoUrl: string;
  primaryColor: string;
  welcomeMessage: string;
  languages: Lang[];
  timezone: string;
  currency: string;
  address: string;
  phone: string;
  email: string;
  emergencyNumber: string;
  policy: ClinicPolicy;
  faq: FaqItem[];
  aiSettings: AiSettings;
  widget: WidgetSettings;
  paymentMode: "test" | "live";
  connectorId: ConnectorId;
  restBaseUrl: string;
  restTokenEnv: string;
  fhirBaseUrl: string;
  googleCalendarId: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClinicPolicy {
  cancellationHours: number;
  refundDays: number;
  rescheduleHours: number;
  paymentMethods: PaymentMethod[];
  privacy: string;
  terms: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  language: Lang;
}

export interface AiSettings {
  model: string;
  temperature: number;
  maxMessages: number;
  systemPrompt: string;
  handoffEmail: string;
  autoConfirmFree: boolean;
}

export interface WidgetSettings {
  title: string;
  subtitle: string;
  position: "bottom-right" | "bottom-left";
  showBranding: boolean;
  quickReplies: string[];
}

export interface AdminUser {
  id: string;
  clinicId: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  tokenHash: string;
  userId: string;
  clinicId: string;
  expiresAt: string;
  createdAt: string;
}

export interface Patient {
  id: string;
  clinicId: string;
  phone: string;
  name: string;
  email: string;
  language: Lang;
  consentAt: string;
  consentVersion: string;
  createdAt: string;
  updatedAt: string;
}

export interface Doctor {
  id: string;
  clinicId: string;
  name: string;
  specialty: string;
  title: string;
  agentId: string;
  workingDays: number[];
  startTime: string;
  endTime: string;
  slotMinutes: number;
  lunchStart: string;
  lunchEnd: string;
  timezone: string;
  telehealth: boolean;
  active: boolean;
  connectorId: ConnectorId;
  externalId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Service {
  id: string;
  clinicId: string;
  name: string;
  description: string;
  durationMinutes: number;
  feeCents: number;
  currency: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AvailabilityRule {
  id: string;
  clinicId: string;
  doctorId: string;
  dateFrom: string;
  dateTo: string;
  weekday: number | null;
  type: "holiday" | "blocked" | "break";
  startTime: string;
  endTime: string;
  reason: string;
  createdAt: string;
}

export interface Appointment {
  id: string;
  clinicId: string;
  patientId: string;
  doctorId: string;
  serviceId: string;
  date: string;
  time: string;
  reason: string;
  urgency: Urgency;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  paymentProvider?: PaymentProvider;
  amountCents: number;
  currency: string;
  stripeSessionId?: string;
  paymentIntentId?: string;
  holdExpiresAt?: string;
  confirmedAt?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  refundStatus?: "none" | "requested" | "refunded" | "failed";
  calendarEventId?: string;
  connectorId: ConnectorId;
  externalAppointmentId?: string;
  language: Lang;
  source: "widget" | "admin" | "connector";
  safetyFlags: string[];
  handoffNote?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SlotSuggestion {
  doctorId: string;
  doctorName: string;
  serviceId: string;
  date: string;
  time: string;
}

export interface ChatMessageRecord {
  id: string;
  clinicId: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: string;
}

export interface ConversationState {
  patientId?: string;
  phone?: string;
  name?: string;
  email?: string;
  reason?: string;
  doctorId?: string;
  serviceId?: string;
  date?: string;
  time?: string;
  holdId?: string;
  appointmentId?: string;
  verificationToken?: string;
  paymentStatus?: PaymentStatus;
  messagesSinceHold: number;
  requestedFields: string[];
  handoff: boolean;
  summaryShown: boolean;
}

export interface Conversation {
  id: string;
  clinicId: string;
  patientId?: string;
  language: Lang;
  state: ConversationState;
  createdAt: string;
  updatedAt: string;
}

export interface OtpChallenge {
  id: string;
  clinicId: string;
  phone: string;
  purpose: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  status: "pending" | "verified" | "expired" | "consumed";
  lastSentAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Verification {
  tokenHash: string;
  clinicId: string;
  phone: string;
  patientId: string;
  expiresAt: string;
  used: boolean;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  clinicId: string;
  appointmentId: string;
  provider: PaymentProvider;
  providerRef: string;
  amountCents: number;
  currency: string;
  status: "pending" | "paid" | "failed" | "refunded";
  mode: "test" | "demo";
  method: PaymentMethod;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: string;
  clinicId: string;
  actorType: "patient" | "admin" | "ai" | "system" | "gateway";
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  at: string;
  ip: string;
}

export interface NotificationLog {
  id: string;
  clinicId: string;
  appointmentId: string;
  channel: "sms" | "whatsapp" | "email";
  template: string;
  status: "sent" | "failed" | "simulated";
  provider: string;
  payload: Record<string, unknown>;
  at: string;
}

export interface BookingSummary {
  appointmentId: string;
  doctorName: string;
  serviceName: string;
  date: string;
  time: string;
  clinicName: string;
  patientName: string;
  phone: string;
  amountCents: number;
  currency: string;
  paymentStatus: PaymentStatus;
  status: AppointmentStatus;
  holdExpiresAt?: string;
  language: Lang;
}

export interface ChatResponse {
  conversationId: string;
  language: Lang;
  reply: string;
  intent: string;
  missing: string[];
  suggestions: SlotSuggestion[];
  summary?: BookingSummary;
  checkoutUrl?: string;
  paymentMode?: PaymentProvider;
  otp?: { challengeId: string; devCode?: string; warning?: string };
  holdExpiresAt?: string;
  urgent: boolean;
  emergency: boolean;
  handoff: boolean;
  usedFallback: boolean;
  warning?: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
}

export interface SafetyAnalysis {
  level: Urgency;
  emergency: boolean;
  flags: string[];
  score: number;
  message?: string;
}
