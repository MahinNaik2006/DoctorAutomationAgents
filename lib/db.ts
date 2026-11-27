import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { buildSeed } from "./seed";
import type {
  AdminUser,
  Appointment,
  AppointmentStatus,
  AiSettings,
  AuditEvent,
  AvailabilityRule,
  Clinic,
  ClinicPolicy,
  Conversation,
  ConversationState,
  Doctor,
  Lang,
  NotificationLog,
  OtpChallenge,
  Patient,
  PaymentRecord,
  Service,
  Session,
  SlotSuggestion,
  WidgetSettings,
  Verification,
} from "./types";
import { generateSlots, isFutureDate, isValidDateKey } from "./slots";

type Row = Record<string, unknown>;
type Param = string | number | null;

const DB_PATH =
  process.env.DATABASE_PATH || path.join(process.cwd(), "data", "medibook.sqlite");

const cached = globalThis as typeof globalThis & { __medibookDb?: DatabaseSync };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  logo_url TEXT NOT NULL DEFAULT '', primary_color TEXT NOT NULL DEFAULT '#ff7a1a',
  welcome_message TEXT NOT NULL DEFAULT '', languages TEXT NOT NULL DEFAULT '["en","kn","hi"]',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', currency TEXT NOT NULL DEFAULT 'inr',
  address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  emergency_number TEXT NOT NULL DEFAULT '112', policy_json TEXT NOT NULL DEFAULT '{}',
  faq_json TEXT NOT NULL DEFAULT '[]', ai_settings_json TEXT NOT NULL DEFAULT '{}',
  widget_json TEXT NOT NULL DEFAULT '{}', payment_mode TEXT NOT NULL DEFAULT 'test',
  connector_id TEXT NOT NULL DEFAULT 'mock', rest_base_url TEXT NOT NULL DEFAULT '',
  rest_token_env TEXT NOT NULL DEFAULT '', fhir_base_url TEXT NOT NULL DEFAULT '',
  google_calendar_id TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'staff',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(clinic_id, email)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, clinic_id TEXT NOT NULL,
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT 'en',
  consent_at TEXT NOT NULL, consent_version TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(clinic_id, phone)
);
CREATE TABLE IF NOT EXISTS doctors (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, name TEXT NOT NULL, specialty TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', agent_id TEXT NOT NULL DEFAULT '',
  working_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]', start_time TEXT NOT NULL DEFAULT '09:00',
  end_time TEXT NOT NULL DEFAULT '18:00', slot_minutes INTEGER NOT NULL DEFAULT 30,
  lunch_start TEXT NOT NULL DEFAULT '', lunch_end TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', telehealth INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, connector_id TEXT NOT NULL DEFAULT 'mock',
  external_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', duration_minutes INTEGER NOT NULL DEFAULT 30,
  fee_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'inr',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS doctor_services (
  doctor_id TEXT NOT NULL, service_id TEXT NOT NULL, PRIMARY KEY(doctor_id, service_id)
);
CREATE TABLE IF NOT EXISTS availability_rules (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, doctor_id TEXT NOT NULL,
  date_from TEXT NOT NULL DEFAULT '', date_to TEXT NOT NULL DEFAULT '',
  weekday INTEGER, type TEXT NOT NULL, start_time TEXT NOT NULL DEFAULT '',
  end_time TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, patient_id TEXT NOT NULL,
  doctor_id TEXT NOT NULL, service_id TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '', urgency TEXT NOT NULL DEFAULT 'routine',
  status TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'unpaid',
  payment_provider TEXT, amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'inr', stripe_session_id TEXT, payment_intent_id TEXT,
  hold_expires_at TEXT, confirmed_at TEXT, cancelled_at TEXT, cancellation_reason TEXT,
  refund_status TEXT NOT NULL DEFAULT 'none', calendar_event_id TEXT,
  connector_id TEXT NOT NULL DEFAULT 'mock', external_appointment_id TEXT,
  language TEXT NOT NULL DEFAULT 'en', source TEXT NOT NULL DEFAULT 'widget',
  safety_flags TEXT NOT NULL DEFAULT '[]', handoff_note TEXT,
  version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS appointments_active_slot
  ON appointments(doctor_id, date, time)
  WHERE status IN ('held','awaiting_payment','confirmed');
CREATE INDEX IF NOT EXISTS appointments_clinic_date ON appointments(clinic_id, date);
CREATE INDEX IF NOT EXISTS appointments_slot_lookup ON appointments(clinic_id, doctor_id, date, time, status);
CREATE INDEX IF NOT EXISTS appointments_holds_expiry ON appointments(status, hold_expires_at);
CREATE TABLE IF NOT EXISTS otp_challenges (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, phone TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'booking', code_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
  last_sent_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS verifications (
  token_hash TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, phone TEXT NOT NULL,
  patient_id TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, appointment_id TEXT NOT NULL,
  provider TEXT NOT NULL, provider_ref TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'inr', status TEXT NOT NULL DEFAULT 'pending',
  mode TEXT NOT NULL DEFAULT 'test', method TEXT NOT NULL DEFAULT 'upi',
  failure_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(provider, provider_ref)
);
CREATE TABLE IF NOT EXISTS webhook_events (
  provider TEXT NOT NULL, event_id TEXT NOT NULL, clinic_id TEXT NOT NULL,
  payload TEXT NOT NULL, processed_at TEXT NOT NULL,
  PRIMARY KEY(provider, event_id)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '', action TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '', entity_id TEXT NOT NULL DEFAULT '',
  metadata TEXT NOT NULL DEFAULT '{}', at TEXT NOT NULL, ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_clinic_at ON audit_logs(clinic_id, at);
CREATE INDEX IF NOT EXISTS payments_appointment ON payments(clinic_id, appointment_id);
CREATE INDEX IF NOT EXISTS verifications_clinic_phone ON verifications(clinic_id, phone);
CREATE TABLE IF NOT EXISTS notification_logs (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, appointment_id TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL, template TEXT NOT NULL, status TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}', at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_clinic_at ON notification_logs(clinic_id, at);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, patient_id TEXT, language TEXT NOT NULL DEFAULT 'en',
  state_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, clinic_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
  role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_clinic_updated ON conversations(clinic_id, updated_at);
CREATE INDEX IF NOT EXISTS messages_conversation_at ON messages(clinic_id, conversation_id, created_at);
`;

function s(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function n(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : Number(value) || 0;
}

function b(value: unknown): boolean {
  return value === 1 || value === true;
}

function parse<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function seedIfEmpty(db: DatabaseSync): void {
  const count = db.prepare("SELECT COUNT(*) AS count FROM clinics").get() as Row;
  if (n(count.count) > 0) return;
  const { seeds, users } = buildSeed();
  const tx = transactionOn(db);
  tx(() => {
    for (const { clinic, doctors, services } of seeds) {
      db.prepare(
        `INSERT INTO clinics (id,slug,name,logo_url,primary_color,welcome_message,languages,timezone,
          currency,address,phone,email,emergency_number,policy_json,faq_json,ai_settings_json,
          widget_json,payment_mode,connector_id,rest_base_url,rest_token_env,fhir_base_url,
          google_calendar_id,active,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        clinic.id, clinic.slug, clinic.name, clinic.logoUrl, clinic.primaryColor, clinic.welcomeMessage,
        JSON.stringify(clinic.languages), clinic.timezone, clinic.currency, clinic.address, clinic.phone,
        clinic.email, clinic.emergencyNumber, JSON.stringify(clinic.policy), JSON.stringify(clinic.faq),
        JSON.stringify(clinic.aiSettings), JSON.stringify(clinic.widget), clinic.paymentMode,
        clinic.connectorId, clinic.restBaseUrl, clinic.restTokenEnv, clinic.fhirBaseUrl,
        clinic.googleCalendarId, 1, clinic.createdAt, clinic.updatedAt,
      );
      for (const doctor of doctors) {
        db.prepare(
          `INSERT INTO doctors (id,clinic_id,name,specialty,title,agent_id,working_days,start_time,
            end_time,slot_minutes,lunch_start,lunch_end,timezone,telehealth,active,connector_id,
            external_id,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          doctor.id, doctor.clinicId, doctor.name, doctor.specialty, doctor.title, doctor.agentId,
          JSON.stringify(doctor.workingDays), doctor.startTime, doctor.endTime, doctor.slotMinutes,
          doctor.lunchStart, doctor.lunchEnd, doctor.timezone, doctor.telehealth ? 1 : 0, 1,
          doctor.connectorId, doctor.externalId, doctor.createdAt, doctor.updatedAt,
        );
      }
      for (const service of services) {
        db.prepare(
          `INSERT INTO services (id,clinic_id,name,description,duration_minutes,fee_cents,currency,
            active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          service.id, service.clinicId, service.name, service.description, service.durationMinutes,
          service.feeCents, service.currency, 1, service.createdAt, service.updatedAt,
        );
      }
      for (const doctor of doctors) {
        for (const service of services) {
          db.prepare("INSERT OR IGNORE INTO doctor_services (doctor_id, service_id) VALUES (?, ?)").run(
            doctor.id, service.id,
          );
        }
      }
    }
    for (const user of users) {
      db.prepare(
        `INSERT INTO users (id,clinic_id,email,name,password_hash,role,active,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      ).run(
        user.id, user.clinicId, user.email, user.name, user.passwordHash, user.role, 1,
        user.createdAt, user.updatedAt,
      );
    }
    db.prepare(
      `INSERT INTO audit_logs (id,clinic_id,actor_type,actor_id,action,entity_type,entity_id,metadata,at,ip)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(randomUUID(), seeds[0].clinic.id, "system", "seed", "system.seeded", "clinic", "3", "{}", new Date().toISOString(), "");
  });
}

function transactionOn(db: DatabaseSync): <T>(fn: () => T) => T {
  let depth = 0;
  return <T>(fn: () => T): T => {
    if (depth === 0) db.exec("BEGIN IMMEDIATE");
    else db.exec(`SAVEPOINT sp_${depth}`);
    depth += 1;
    const marker = depth - 1;
    try {
      const result = fn();
      if (marker === 0) db.exec("COMMIT");
      else db.exec(`RELEASE sp_${marker}`);
      depth -= 1;
      return result;
    } catch (error) {
      if (marker === 0) db.exec("ROLLBACK");
      else {
        db.exec(`ROLLBACK TO sp_${marker}`);
        db.exec(`RELEASE sp_${marker}`);
      }
      depth -= 1;
      throw error;
    }
  };
}

let transactionImpl: <T>(fn: () => T) => T;

export function getDb(): DatabaseSync {
  if (cached.__medibookDb) return cached.__medibookDb;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA cache_size = -8000");
  db.exec("PRAGMA temp_store = MEMORY");
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(SCHEMA);
  transactionImpl = transactionOn(db);
  seedIfEmpty(db);
  cached.__medibookDb = db;
  return db;
}

export function transaction<T>(fn: () => T): T {
  getDb();
  return transactionImpl(fn);
}

function one(sql: string, params: Param[] = []): Row | undefined {
  return getDb().prepare(sql).get(...params) as Row | undefined;
}

function all(sql: string, params: Param[] = []): Row[] {
  return getDb().prepare(sql).all(...params) as Row[];
}

function run(sql: string, params: Param[] = []): void {
  getDb().prepare(sql).run(...params);
}

function mapClinic(row: Row): Clinic {
  return {
    id: s(row.id), slug: s(row.slug), name: s(row.name), logoUrl: s(row.logo_url),
    primaryColor: s(row.primary_color), welcomeMessage: s(row.welcome_message),
    languages: parse<Lang[]>(row.languages, ["en", "kn", "hi"]), timezone: s(row.timezone),
    currency: s(row.currency), address: s(row.address), phone: s(row.phone), email: s(row.email),
    emergencyNumber: s(row.emergency_number),
    policy: parse<ClinicPolicy>(row.policy_json, { cancellationHours: 4, refundDays: 7, rescheduleHours: 2, paymentMethods: ["upi", "card", "demo"], privacy: "", terms: "" }),
    faq: parse(row.faq_json, []), aiSettings: parse<AiSettings>(row.ai_settings_json, { model: "gpt-4.1-mini", temperature: 0.2, maxMessages: 5, systemPrompt: "", handoffEmail: "", autoConfirmFree: true }),
    widget: parse<WidgetSettings>(row.widget_json, { title: "", subtitle: "", position: "bottom-right", showBranding: true, quickReplies: [] }),
    paymentMode: s(row.payment_mode) === "live" ? "live" : "test",
    connectorId: s(row.connector_id) as Clinic["connectorId"], restBaseUrl: s(row.rest_base_url),
    restTokenEnv: s(row.rest_token_env), fhirBaseUrl: s(row.fhir_base_url),
    googleCalendarId: s(row.google_calendar_id), active: b(row.active),
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

function mapDoctor(row: Row): Doctor {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), name: s(row.name), specialty: s(row.specialty),
    title: s(row.title), agentId: s(row.agent_id), workingDays: parse<number[]>(row.working_days, [1, 2, 3, 4, 5]),
    startTime: s(row.start_time), endTime: s(row.end_time), slotMinutes: n(row.slot_minutes),
    lunchStart: s(row.lunch_start), lunchEnd: s(row.lunch_end), timezone: s(row.timezone),
    telehealth: b(row.telehealth), active: b(row.active),
    connectorId: s(row.connector_id) as Doctor["connectorId"], externalId: s(row.external_id),
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

function mapService(row: Row): Service {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), name: s(row.name), description: s(row.description),
    durationMinutes: n(row.duration_minutes), feeCents: n(row.fee_cents), currency: s(row.currency),
    active: b(row.active), createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

function mapPatient(row: Row): Patient {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), phone: s(row.phone), name: s(row.name),
    email: s(row.email), language: s(row.language) as Lang, consentAt: s(row.consent_at),
    consentVersion: s(row.consent_version), createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

function mapAppointment(row: Row): Appointment {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), patientId: s(row.patient_id), doctorId: s(row.doctor_id),
    serviceId: s(row.service_id), date: s(row.date), time: s(row.time), reason: s(row.reason),
    urgency: s(row.urgency) as Appointment["urgency"], status: s(row.status) as AppointmentStatus,
    paymentStatus: s(row.payment_status) as Appointment["paymentStatus"],
    paymentProvider: row.payment_provider ? s(row.payment_provider) as Appointment["paymentProvider"] : undefined,
    amountCents: n(row.amount_cents), currency: s(row.currency),
    stripeSessionId: row.stripe_session_id ? s(row.stripe_session_id) : undefined,
    paymentIntentId: row.payment_intent_id ? s(row.payment_intent_id) : undefined,
    holdExpiresAt: row.hold_expires_at ? s(row.hold_expires_at) : undefined,
    confirmedAt: row.confirmed_at ? s(row.confirmed_at) : undefined,
    cancelledAt: row.cancelled_at ? s(row.cancelled_at) : undefined,
    cancellationReason: row.cancellation_reason ? s(row.cancellation_reason) : undefined,
    refundStatus: s(row.refund_status) as Appointment["refundStatus"],
    calendarEventId: row.calendar_event_id ? s(row.calendar_event_id) : undefined,
    connectorId: s(row.connector_id) as Appointment["connectorId"],
    externalAppointmentId: row.external_appointment_id ? s(row.external_appointment_id) : undefined,
    language: s(row.language) as Lang, source: s(row.source) as Appointment["source"],
    safetyFlags: parse<string[]>(row.safety_flags, []),
    handoffNote: row.handoff_note ? s(row.handoff_note) : undefined,
    version: n(row.version), createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

function mapUser(row: Row): AdminUser {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), email: s(row.email), name: s(row.name),
    role: s(row.role) as AdminUser["role"], active: b(row.active),
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

function mapAudit(row: Row): AuditEvent {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), actorType: s(row.actor_type) as AuditEvent["actorType"],
    actorId: s(row.actor_id), action: s(row.action), entityType: s(row.entity_type),
    entityId: s(row.entity_id), metadata: parse(row.metadata, {}), at: s(row.at), ip: s(row.ip),
  };
}

const HOLD_MINUTES = Number(process.env.HOLD_MINUTES || 10);

export function listClinics(): Clinic[] {
  return all("SELECT * FROM clinics ORDER BY name").map(mapClinic);
}

export function getClinicById(id: string): Clinic | undefined {
  const row = one("SELECT * FROM clinics WHERE id = ?", [id]);
  return row ? mapClinic(row) : undefined;
}

export function getClinicBySlug(slug: string): Clinic | undefined {
  const row = one("SELECT * FROM clinics WHERE slug = ?", [slug]);
  return row ? mapClinic(row) : undefined;
}

export function updateClinic(id: string, patch: Record<string, unknown>): Clinic {
  const clinic = getClinicById(id);
  if (!clinic) throw new Error("Clinic not found");
  const fields: Record<string, string> = {
    name: "name", logoUrl: "logo_url", primaryColor: "primary_color", welcomeMessage: "welcome_message",
    address: "address", phone: "phone", email: "email", emergencyNumber: "emergency_number",
    timezone: "timezone", currency: "currency", paymentMode: "payment_mode", connectorId: "connector_id",
    restBaseUrl: "rest_base_url", restTokenEnv: "rest_token_env", fhirBaseUrl: "fhir_base_url",
    googleCalendarId: "google_calendar_id", active: "active",
  };
  const sets: string[] = [];
  const values: Param[] = [];
  for (const [key, column] of Object.entries(fields)) {
    if (patch[key] === undefined) continue;
    const value = patch[key];
    sets.push(`${column} = ?`);
    values.push(typeof value === "boolean" ? (value ? 1 : 0) : typeof value === "number" ? value : s(value));
  }
  const jsonFields: Record<string, string> = {
    policy: "policy_json", faq: "faq_json", aiSettings: "ai_settings_json", widget: "widget_json", languages: "languages",
  };
  for (const [key, column] of Object.entries(jsonFields)) {
    if (patch[key] === undefined) continue;
    sets.push(`${column} = ?`);
    values.push(JSON.stringify(patch[key]));
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id);
    run(`UPDATE clinics SET ${sets.join(", ")} WHERE id = ?`, values);
  }
  return getClinicById(id)!;
}

export function getUserByEmail(clinicId: string, email: string): (AdminUser & { passwordHash: string }) | undefined {
  const row = one("SELECT * FROM users WHERE clinic_id = ? AND lower(email) = lower(?)", [clinicId, email.trim()]);
  if (!row) return undefined;
  const passwordRow = one("SELECT password_hash FROM users WHERE id = ?", [s(row.id)]);
  return { ...mapUser(row), passwordHash: s(passwordRow?.password_hash) };
}

export function getUserById(id: string): AdminUser | undefined {
  const row = one("SELECT * FROM users WHERE id = ?", [id]);
  return row ? mapUser(row) : undefined;
}

export function listUsers(clinicId: string): AdminUser[] {
  return all("SELECT * FROM users WHERE clinic_id = ? ORDER BY created_at", [clinicId]).map(mapUser);
}

export function createUser(input: { clinicId: string; email: string; name: string; passwordHash: string; role: string }): AdminUser {
  const id = `usr-${randomUUID()}`;
  const stamp = new Date().toISOString();
  run(
    "INSERT INTO users (id,clinic_id,email,name,password_hash,role,active,created_at,updated_at) VALUES (?,?,?,?,?,?,1,?,?)",
    [id, input.clinicId, input.email.toLowerCase(), input.name, input.passwordHash, input.role, stamp, stamp],
  );
  return getUserById(id)!;
}

export function updateUser(id: string, clinicId: string, patch: Record<string, unknown>): AdminUser {
  const sets: string[] = [];
  const values: Param[] = [];
  for (const key of ["name", "email", "role", "password_hash", "active"] as const) {
    if (patch[key] === undefined) continue;
    sets.push(`${key} = ?`);
    values.push(key === "active" ? (patch[key] ? 1 : 0) : s(patch[key]));
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id, clinicId);
    run(`UPDATE users SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
  }
  return getUserById(id)!;
}

export function deleteUser(id: string, clinicId: string): void {
  run("DELETE FROM users WHERE id = ? AND clinic_id = ?", [id, clinicId]);
  run("DELETE FROM sessions WHERE user_id = ? AND clinic_id = ?", [id, clinicId]);
}

export function createSession(userId: string, clinicId: string, tokenHash: string, ttlHours = 12): Session {
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlHours * 3600_000).toISOString();
  run("INSERT INTO sessions (token_hash,user_id,clinic_id,expires_at,created_at) VALUES (?,?,?,?,?)", [tokenHash, userId, clinicId, expiresAt, createdAt]);
  return { tokenHash, userId, clinicId, expiresAt, createdAt };
}

export function getSession(tokenHash: string): (Session & { role: string }) | undefined {
  const row = one(
    `SELECT se.*, u.role FROM sessions se JOIN users u ON u.id = se.user_id
     WHERE se.token_hash = ? AND se.expires_at > ? AND u.active = 1`,
    [tokenHash, new Date().toISOString()],
  );
  if (!row) return undefined;
  return {
    tokenHash: s(row.token_hash), userId: s(row.user_id), clinicId: s(row.clinic_id),
    expiresAt: s(row.expires_at), createdAt: s(row.created_at), role: s(row.role),
  };
}

export function deleteSession(tokenHash: string): void {
  run("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
}

export function getPatientByPhone(clinicId: string, phone: string): Patient | undefined {
  const row = one("SELECT * FROM patients WHERE clinic_id = ? AND phone = ?", [clinicId, normalizePhone(phone)]);
  return row ? mapPatient(row) : undefined;
}

export function getPatientById(clinicId: string, id: string): Patient | undefined {
  const row = one("SELECT * FROM patients WHERE clinic_id = ? AND id = ?", [clinicId, id]);
  return row ? mapPatient(row) : undefined;
}

export function listPatients(clinicId: string): Patient[] {
  return all("SELECT * FROM patients WHERE clinic_id = ? ORDER BY created_at DESC", [clinicId]).map(mapPatient);
}

export function normalizePhone(phone: string): string {
  return phone.replace(/[^\d]/g, "").slice(-10);
}

export function upsertPatient(input: {
  clinicId: string; phone: string; name: string; email: string; language: Lang; consentVersion: string;
}): Patient {
  return transaction(() => {
    const phone = normalizePhone(input.phone);
    const existing = getPatientByPhone(input.clinicId, phone);
    const stamp = new Date().toISOString();
    if (existing) {
      run(
        "UPDATE patients SET name = ?, email = ?, language = ?, consent_at = ?, consent_version = ?, updated_at = ? WHERE id = ? AND clinic_id = ?",
        [input.name.trim() || existing.name, input.email.trim(), input.language, stamp, input.consentVersion, stamp, existing.id, input.clinicId],
      );
      return getPatientById(input.clinicId, existing.id)!;
    }
    const id = `pat-${randomUUID()}`;
    run(
      `INSERT INTO patients (id,clinic_id,phone,name,email,language,consent_at,consent_version,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, input.clinicId, phone, input.name.trim(), input.email.trim(), input.language, stamp, input.consentVersion, stamp, stamp],
    );
    return getPatientById(input.clinicId, id)!;
  });
}

export function updatePatient(clinicId: string, id: string, patch: Partial<Pick<Patient, "name" | "email" | "language">>): Patient {
  const sets: string[] = [];
  const values: Param[] = [];
  for (const key of ["name", "email", "language"] as const) {
    if (patch[key] === undefined) continue;
    sets.push(`${key} = ?`);
    values.push(patch[key]);
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id, clinicId);
    run(`UPDATE patients SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
  }
  return getPatientById(clinicId, id)!;
}

export function deletePatient(clinicId: string, id: string): void {
  transaction(() => {
    run("UPDATE appointments SET patient_id = ?, reason = ?, cancelled_at = COALESCE(cancelled_at, ?), status = CASE WHEN status IN ('held','awaiting_payment') THEN 'cancelled' ELSE status END WHERE patient_id = ? AND clinic_id = ?", ["deleted", "Patient data erased", new Date().toISOString(), id, clinicId]);
    run("DELETE FROM patients WHERE id = ? AND clinic_id = ?", [id, clinicId]);
    addAudit({ clinicId, actorType: "admin", actorId: "admin", action: "patient.deleted", entityType: "patient", entityId: id, metadata: { reason: "data protection request" } });
  });
}

export function listDoctors(clinicId: string, onlyActive = true): Doctor[] {
  return all(`SELECT * FROM doctors WHERE clinic_id = ? ${onlyActive ? "AND active = 1" : ""} ORDER BY name`, [clinicId]).map(mapDoctor);
}

export function getDoctor(clinicId: string, id: string): Doctor | undefined {
  const row = one("SELECT * FROM doctors WHERE clinic_id = ? AND id = ?", [clinicId, id]);
  return row ? mapDoctor(row) : undefined;
}

export function createDoctor(input: Omit<Doctor, "createdAt" | "updatedAt">): Doctor {
  const stamp = new Date().toISOString();
  const id = input.id || `doc-${randomUUID()}`;
  run(
    `INSERT INTO doctors (id,clinic_id,name,specialty,title,agent_id,working_days,start_time,end_time,
      slot_minutes,lunch_start,lunch_end,timezone,telehealth,active,connector_id,external_id,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, input.clinicId, input.name, input.specialty, input.title, input.agentId, JSON.stringify(input.workingDays),
      input.startTime, input.endTime, input.slotMinutes, input.lunchStart, input.lunchEnd, input.timezone,
      input.telehealth ? 1 : 0, input.active ? 1 : 0, input.connectorId, input.externalId, stamp, stamp],
  );
  return getDoctor(input.clinicId, id)!;
}

export function updateDoctor(clinicId: string, id: string, patch: Record<string, unknown>): Doctor {
  const fields: Record<string, string> = {
    name: "name", specialty: "specialty", title: "title", agentId: "agent_id", startTime: "start_time",
    endTime: "end_time", slotMinutes: "slot_minutes", lunchStart: "lunch_start", lunchEnd: "lunch_end",
    timezone: "timezone", telehealth: "telehealth", active: "active", connectorId: "connector_id", externalId: "external_id",
  };
  const sets: string[] = [];
  const values: Param[] = [];
  for (const [key, column] of Object.entries(fields)) {
    if (patch[key] === undefined) continue;
    const value = patch[key];
    sets.push(`${column} = ?`);
    values.push(typeof value === "boolean" ? (value ? 1 : 0) : typeof value === "number" ? value : s(value));
  }
  if (patch.workingDays !== undefined) {
    sets.push("working_days = ?");
    values.push(JSON.stringify(patch.workingDays));
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id, clinicId);
    run(`UPDATE doctors SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
  }
  return getDoctor(clinicId, id)!;
}

export function deleteDoctor(clinicId: string, id: string): void {
  transaction(() => {
    run("DELETE FROM doctor_services WHERE doctor_id = ?", [id]);
    run("DELETE FROM availability_rules WHERE doctor_id = ? AND clinic_id = ?", [id, clinicId]);
    run("UPDATE doctors SET active = 0, updated_at = ? WHERE id = ? AND clinic_id = ?", [new Date().toISOString(), id, clinicId]);
  });
}

export function listServices(clinicId: string, doctorId?: string): Service[] {
  if (doctorId) {
    return all(
      `SELECT se.* FROM services se JOIN doctor_services ds ON ds.service_id = se.id
       WHERE se.clinic_id = ? AND ds.doctor_id = ? AND se.active = 1 ORDER BY se.name`,
      [clinicId, doctorId],
    ).map(mapService);
  }
  return all("SELECT * FROM services WHERE clinic_id = ? ORDER BY name", [clinicId]).map(mapService);
}

export function getService(clinicId: string, id: string): Service | undefined {
  const row = one("SELECT * FROM services WHERE clinic_id = ? AND id = ?", [clinicId, id]);
  return row ? mapService(row) : undefined;
}

export function createService(input: Omit<Service, "createdAt" | "updatedAt">): Service {
  const stamp = new Date().toISOString();
  const id = input.id || `svc-${randomUUID()}`;
  run(
    `INSERT INTO services (id,clinic_id,name,description,duration_minutes,fee_cents,currency,active,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [id, input.clinicId, input.name, input.description, input.durationMinutes, input.feeCents, input.currency, input.active ? 1 : 0, stamp, stamp],
  );
  return getService(input.clinicId, id)!;
}

export function updateService(clinicId: string, id: string, patch: Record<string, unknown>): Service {
  const fields: Record<string, string> = { name: "name", description: "description", durationMinutes: "duration_minutes", feeCents: "fee_cents", currency: "currency", active: "active" };
  const sets: string[] = [];
  const values: Param[] = [];
  for (const [key, column] of Object.entries(fields)) {
    if (patch[key] === undefined) continue;
    const value = patch[key];
    sets.push(`${column} = ?`);
    values.push(typeof value === "boolean" ? (value ? 1 : 0) : typeof value === "number" ? value : s(value));
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id, clinicId);
    run(`UPDATE services SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
  }
  return getService(clinicId, id)!;
}

export function deleteService(clinicId: string, id: string): void {
  transaction(() => {
    run("DELETE FROM doctor_services WHERE service_id = ?", [id]);
    run("UPDATE services SET active = 0, updated_at = ? WHERE id = ? AND clinic_id = ?", [new Date().toISOString(), id, clinicId]);
  });
}

export function assignServiceToDoctor(clinicId: string, doctorId: string, serviceId: string): void {
  const doctor = getDoctor(clinicId, doctorId);
  const service = getService(clinicId, serviceId);
  if (!doctor || !service) throw new Error("Doctor or service not found in this clinic");
  run("INSERT OR IGNORE INTO doctor_services (doctor_id, service_id) VALUES (?, ?)", [doctorId, serviceId]);
}

export function unassignServiceFromDoctor(doctorId: string, serviceId: string): void {
  run("DELETE FROM doctor_services WHERE doctor_id = ? AND service_id = ?", [doctorId, serviceId]);
}

function mapRule(row: Row): AvailabilityRule {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), doctorId: s(row.doctor_id), dateFrom: s(row.date_from),
    dateTo: s(row.date_to), weekday: row.weekday == null ? null : n(row.weekday),
    type: s(row.type) as AvailabilityRule["type"], startTime: s(row.start_time), endTime: s(row.end_time),
    reason: s(row.reason), createdAt: s(row.created_at),
  };
}

export function listAvailabilityRules(clinicId: string): AvailabilityRule[] {
  return all("SELECT * FROM availability_rules WHERE clinic_id = ? ORDER BY date_from, weekday", [clinicId]).map(mapRule);
}

export function createAvailabilityRule(input: AvailabilityRule): AvailabilityRule {
  const id = input.id || `rule-${randomUUID()}`;
  run(
    `INSERT INTO availability_rules (id,clinic_id,doctor_id,date_from,date_to,weekday,type,start_time,end_time,reason,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [id, input.clinicId, input.doctorId, input.dateFrom, input.dateTo, input.weekday, input.type, input.startTime, input.endTime, input.reason, new Date().toISOString()],
  );
  return mapRule(one("SELECT * FROM availability_rules WHERE id = ?", [id])!);
}

export function deleteAvailabilityRule(clinicId: string, id: string): void {
  run("DELETE FROM availability_rules WHERE id = ? AND clinic_id = ?", [id, clinicId]);
}

export function getAvailabilityRules(clinicId: string, doctorId: string, date: string): AvailabilityRule[] {
  return all(
    `SELECT * FROM availability_rules WHERE clinic_id = ? AND doctor_id = ? AND
      ((date_from = '' AND date_to = '') OR (date_from <= ? AND date_to >= ?))`,
    [clinicId, doctorId, date, date],
  ).map(mapRule).filter((rule) => rule.weekday == null || rule.weekday === new Date(`${date}T12:00:00`).getDay());
}

export function getAvailableSlots(clinicId: string, doctorId: string, date: string): string[] {
  const doctor = getDoctor(clinicId, doctorId);
  if (!doctor) return [];
  let slots = generateSlots(doctor, date);
  const rules = getAvailabilityRules(clinicId, doctorId, date);
  slots = slots.filter((time) => {
    for (const rule of rules) {
      if (rule.type === "holiday") return false;
      if ((rule.type === "blocked" || rule.type === "break") && (!rule.startTime || time >= rule.startTime) && (!rule.endTime || time < rule.endTime)) return false;
    }
    return true;
  });
  const taken = new Set(
    all(
      `SELECT time FROM appointments WHERE clinic_id = ? AND doctor_id = ? AND date = ?
       AND status IN ('held','awaiting_payment','confirmed')`,
      [clinicId, doctorId, date],
    ).map((row) => s(row.time)),
  );
  return slots.filter((time) => !taken.has(time));
}

export interface HoldInput {
  clinicId: string; patientId: string; doctorId: string; serviceId: string; date: string; time: string;
  reason: string; urgency: string; language: Lang; safetyFlags: string[]; handoffNote?: string;
  connectorId?: string; source?: Appointment["source"];
}

export function createHold(input: HoldInput): Appointment {
  return transaction(() => {
    expireHolds(input.clinicId);
    const doctor = getDoctor(input.clinicId, input.doctorId);
    const service = getService(input.clinicId, input.serviceId);
    if (!doctor || !service) throw new Error("Doctor or service not available for this clinic");
    if (!isValidDateKey(input.date) || !isFutureDate(input.date)) throw new Error("Choose a valid future date");
    if (!getAvailableSlots(input.clinicId, input.doctorId, input.date).includes(input.time)) {
      throw new Error("That slot is no longer available");
    }
    const stamp = new Date().toISOString();
    const id = `apt-${randomUUID()}`;
    const holdExpiresAt = new Date(Date.now() + HOLD_MINUTES * 60_000).toISOString();
    try {
      run(
        `INSERT INTO appointments (id,clinic_id,patient_id,doctor_id,service_id,date,time,reason,urgency,
          status,payment_status,amount_cents,currency,hold_expires_at,connector_id,language,source,
          safety_flags,handoff_note,version,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,'held','unpaid',?,?,?,?,?,?,?,?,1,?,?)`,
        [id, input.clinicId, input.patientId, input.doctorId, input.serviceId, input.date, input.time,
          input.reason, input.urgency, service.feeCents, service.currency, holdExpiresAt,
          input.connectorId || doctor.connectorId, input.language, input.source || "widget",
          JSON.stringify(input.safetyFlags), input.handoffNote || null, stamp, stamp],
      );
    } catch (error) {
      if (String(error).includes("UNIQUE")) throw new Error("That slot was just taken. Please choose another time.");
      throw error;
    }
    addAudit({ clinicId: input.clinicId, actorType: "system", actorId: id, action: "slot.held", entityType: "appointment", entityId: id, metadata: { date: input.date, time: input.time } });
    return getAppointment(input.clinicId, id)!;
  });
}

export function expireHolds(clinicId?: string): number {
  const now = new Date().toISOString();
  const rows = clinicId
    ? all("SELECT id, clinic_id FROM appointments WHERE clinic_id = ? AND status = 'held' AND hold_expires_at < ?", [clinicId, now])
    : all("SELECT id, clinic_id FROM appointments WHERE status = 'held' AND hold_expires_at < ?", [now]);
  for (const row of rows) {
    run(
      "UPDATE appointments SET status = 'cancelled', cancellation_reason = 'hold_expired', cancelled_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND status = 'held'",
      [now, now, s(row.id)],
    );
    addAudit({ clinicId: s(row.clinic_id), actorType: "system", actorId: s(row.id), action: "hold.expired", entityType: "appointment", entityId: s(row.id), metadata: {} });
  }
  return rows.length;
}

export function getAppointment(clinicId: string, id: string): Appointment | undefined {
  const row = one("SELECT * FROM appointments WHERE clinic_id = ? AND id = ?", [clinicId, id]);
  return row ? mapAppointment(row) : undefined;
}

export function getAppointmentBySession(clinicId: string, sessionId: string): Appointment | undefined {
  const row = one("SELECT * FROM appointments WHERE clinic_id = ? AND stripe_session_id = ?", [clinicId, sessionId]);
  return row ? mapAppointment(row) : undefined;
}

export function listAppointments(clinicId: string, patientId?: string): Appointment[] {
  const rows = patientId
    ? all("SELECT * FROM appointments WHERE clinic_id = ? AND patient_id = ? ORDER BY date DESC, time DESC", [clinicId, patientId])
    : all("SELECT * FROM appointments WHERE clinic_id = ? ORDER BY date DESC, time DESC", [clinicId]);
  return rows.map(mapAppointment);
}

const APPOINTMENT_COLUMNS: Record<string, string> = {
  status: "status", paymentStatus: "payment_status", paymentProvider: "payment_provider",
  amountCents: "amount_cents", currency: "currency", stripeSessionId: "stripe_session_id",
  paymentIntentId: "payment_intent_id", holdExpiresAt: "hold_expires_at", confirmedAt: "confirmed_at",
  cancelledAt: "cancelled_at", cancellationReason: "cancellation_reason", refundStatus: "refund_status",
  calendarEventId: "calendar_event_id", externalAppointmentId: "external_appointment_id",
  handoffNote: "handoff_note", safetyFlags: "safety_flags", reason: "reason", date: "date", time: "time",
  doctorId: "doctor_id", serviceId: "service_id", urgency: "urgency",
};

export function updateAppointment(clinicId: string, id: string, patch: Record<string, unknown>): Appointment {
  return transaction(() => {
    const current = getAppointment(clinicId, id);
    if (!current) throw new Error("Appointment not found");
    const sets: string[] = [];
    const values: Param[] = [];
    for (const [key, column] of Object.entries(APPOINTMENT_COLUMNS)) {
      if (patch[key] === undefined) continue;
      const value = patch[key];
      sets.push(`${column} = ?`);
      values.push(value === null ? null : key === "safetyFlags" ? JSON.stringify(value) : typeof value === "number" ? value : s(value));
    }
    sets.push("version = version + 1", "updated_at = ?");
    values.push(new Date().toISOString(), id, clinicId);
    run(`UPDATE appointments SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
    addAudit({ clinicId, actorType: "system", actorId: id, action: "appointment.updated", entityType: "appointment", entityId: id, metadata: { patch: Object.keys(patch) } });
    return getAppointment(clinicId, id)!;
  });
}

export function cancelAppointment(clinicId: string, id: string, reason: string): Appointment {
  return updateAppointment(clinicId, id, { status: "cancelled", cancellationReason: reason, cancelledAt: new Date().toISOString() });
}

export function rescheduleAppointment(clinicId: string, id: string, date: string, time: string): Appointment {
  return transaction(() => {
    const current = getAppointment(clinicId, id);
    if (!current) throw new Error("Appointment not found");
    if (!getAvailableSlots(clinicId, current.doctorId, date).includes(time)) throw new Error("The requested slot is not available");
    return updateAppointment(clinicId, id, { date, time, status: current.paymentStatus === "paid" ? "confirmed" : "awaiting_payment" });
  });
}

export function saveOtpChallenge(challenge: OtpChallenge): void {
  transaction(() => {
    const now = new Date().toISOString();
    run("DELETE FROM otp_challenges WHERE expires_at < ?", [now]);
    run(
      `INSERT INTO otp_challenges (id,clinic_id,phone,purpose,code_hash,expires_at,attempts,status,last_sent_at,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at,
         attempts = 0, status = 'pending', last_sent_at = excluded.last_sent_at, updated_at = excluded.updated_at`,
      [challenge.id, challenge.clinicId, challenge.phone, challenge.purpose, challenge.codeHash,
        challenge.expiresAt, 0, "pending", challenge.lastSentAt, challenge.createdAt, challenge.updatedAt],
    );
  });
}

export function getOtpChallenge(clinicId: string, id: string): OtpChallenge | undefined {
  const row = one("SELECT * FROM otp_challenges WHERE clinic_id = ? AND id = ?", [clinicId, id]);
  if (!row) return undefined;
  return {
    id: s(row.id), clinicId: s(row.clinic_id), phone: s(row.phone), purpose: s(row.purpose),
    codeHash: s(row.code_hash), expiresAt: s(row.expires_at), attempts: n(row.attempts),
    status: s(row.status) as OtpChallenge["status"], lastSentAt: s(row.last_sent_at),
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

export function updateOtpChallenge(clinicId: string, id: string, patch: Partial<Pick<OtpChallenge, "attempts" | "status" | "lastSentAt">>): void {
  const sets: string[] = [];
  const values: Param[] = [];
  if (patch.attempts !== undefined) { sets.push("attempts = ?"); values.push(patch.attempts); }
  if (patch.status) { sets.push("status = ?"); values.push(patch.status); }
  if (patch.lastSentAt) { sets.push("last_sent_at = ?"); values.push(patch.lastSentAt); }
  if (sets.length) {
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id, clinicId);
    run(`UPDATE otp_challenges SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
  }
}

export function createVerification(clinicId: string, phone: string, patientId: string, tokenHash: string, ttlMinutes = 15): Verification {
  const record: Verification = {
    tokenHash, clinicId, phone: normalizePhone(phone), patientId,
    expiresAt: new Date(Date.now() + ttlMinutes * 60_000).toISOString(), used: false,
    createdAt: new Date().toISOString(),
  };
  run(
    "INSERT INTO verifications (token_hash,clinic_id,phone,patient_id,expires_at,used,created_at) VALUES (?,?,?,?,?,0,?)",
    [record.tokenHash, record.clinicId, record.phone, record.patientId, record.expiresAt, record.createdAt],
  );
  return record;
}

export function getVerification(clinicId: string, tokenHash: string): Verification | undefined {
  const row = one("SELECT * FROM verifications WHERE clinic_id = ? AND token_hash = ?", [clinicId, tokenHash]);
  if (!row) return undefined;
  return {
    tokenHash: s(row.token_hash), clinicId: s(row.clinic_id), phone: s(row.phone), patientId: s(row.patient_id),
    expiresAt: s(row.expires_at), used: b(row.used), createdAt: s(row.created_at),
  };
}

export function useVerification(clinicId: string, tokenHash: string): void {
  run("UPDATE verifications SET used = 1 WHERE clinic_id = ? AND token_hash = ?", [clinicId, tokenHash]);
}

export function bindVerificationPatient(clinicId: string, tokenHash: string, patientId: string): void {
  run("UPDATE verifications SET patient_id = ? WHERE clinic_id = ? AND token_hash = ?", [patientId, clinicId, tokenHash]);
}

export function createPayment(input: Omit<PaymentRecord, "createdAt" | "updatedAt">): PaymentRecord {
  const stamp = new Date().toISOString();
  try {
    run(
      `INSERT INTO payments (id,clinic_id,appointment_id,provider,provider_ref,amount_cents,currency,status,mode,method,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [input.id, input.clinicId, input.appointmentId, input.provider, input.providerRef, input.amountCents,
        input.currency, input.status, input.mode, input.method, stamp, stamp],
    );
  } catch (error) {
    if (String(error).includes("UNIQUE")) return getPaymentByRef(input.provider, input.providerRef)!;
    throw error;
  }
  return getPaymentByRef(input.provider, input.providerRef)!;
}

export function getPaymentByRef(provider: string, ref: string): PaymentRecord | undefined {
  const row = one("SELECT * FROM payments WHERE provider = ? AND provider_ref = ?", [provider, ref]);
  return row ? mapPayment(row) : undefined;
}

export function listPayments(clinicId: string): PaymentRecord[] {
  return all("SELECT * FROM payments WHERE clinic_id = ? ORDER BY created_at DESC", [clinicId]).map(mapPayment);
}

function mapPayment(row: Row): PaymentRecord {
  return {
    id: s(row.id), clinicId: s(row.clinic_id), appointmentId: s(row.appointment_id),
    provider: s(row.provider) as PaymentRecord["provider"], providerRef: s(row.provider_ref),
    amountCents: n(row.amount_cents), currency: s(row.currency), status: s(row.status) as PaymentRecord["status"],
    mode: s(row.mode) as PaymentRecord["mode"], method: s(row.method) as PaymentRecord["method"],
    failureReason: row.failure_reason ? s(row.failure_reason) : undefined,
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

export function updatePayment(clinicId: string, id: string, patch: Partial<Pick<PaymentRecord, "status" | "failureReason" | "providerRef">>): PaymentRecord {
  const sets: string[] = [];
  const values: Param[] = [];
  if (patch.status) { sets.push("status = ?"); values.push(patch.status); }
  if (patch.failureReason !== undefined) { sets.push("failure_reason = ?"); values.push(patch.failureReason); }
  if (patch.providerRef) { sets.push("provider_ref = ?"); values.push(patch.providerRef); }
  sets.push("updated_at = ?");
  values.push(new Date().toISOString(), id, clinicId);
  run(`UPDATE payments SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
  return mapPayment(one("SELECT * FROM payments WHERE id = ? AND clinic_id = ?", [id, clinicId])!);
}

export function claimWebhookEvent(provider: string, eventId: string, clinicId: string): boolean {
  try {
    run("INSERT INTO webhook_events (provider,event_id,clinic_id,payload,processed_at) VALUES (?,?,?,?,?)", [provider, eventId, clinicId, "{}", new Date().toISOString()]);
    return true;
  } catch (error) {
    if (String(error).includes("UNIQUE")) return false;
    throw error;
  }
}

export interface AuditInput {
  clinicId: string; actorType: AuditEvent["actorType"]; actorId: string; action: string;
  entityType?: string; entityId?: string; metadata?: Record<string, unknown>; ip?: string;
}

export function addAudit(input: AuditInput): void {
  run(
    `INSERT INTO audit_logs (id,clinic_id,actor_type,actor_id,action,entity_type,entity_id,metadata,at,ip)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [randomUUID(), input.clinicId, input.actorType, input.actorId, input.action, input.entityType || "",
      input.entityId || "", JSON.stringify(input.metadata || {}), new Date().toISOString(), input.ip || ""],
  );
}

export function listAudit(clinicId: string, limit = 200): AuditEvent[] {
  return all("SELECT * FROM audit_logs WHERE clinic_id = ? ORDER BY at DESC LIMIT ?", [clinicId, Math.min(limit, 1000)]).map(mapAudit);
}

export function addNotification(input: Omit<NotificationLog, "id" | "at">): NotificationLog {
  const record: NotificationLog = { ...input, id: `ntf-${randomUUID()}`, at: new Date().toISOString() };
  run(
    `INSERT INTO notification_logs (id,clinic_id,appointment_id,channel,template,status,provider,payload,at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [record.id, record.clinicId, record.appointmentId, record.channel, record.template, record.status, record.provider, JSON.stringify(record.payload), record.at],
  );
  return record;
}

export function listNotifications(clinicId: string, limit = 200): NotificationLog[] {
  return all("SELECT * FROM notification_logs WHERE clinic_id = ? ORDER BY at DESC LIMIT ?", [clinicId, Math.min(limit, 1000)]).map((row): NotificationLog => ({
    id: s(row.id), clinicId: s(row.clinic_id), appointmentId: s(row.appointment_id), channel: s(row.channel) as NotificationLog["channel"],
    template: s(row.template), status: s(row.status) as NotificationLog["status"], provider: s(row.provider),
    payload: parse(row.payload, {}), at: s(row.at),
  }));
}

export function createConversation(clinicId: string, language: Lang): Conversation {
  const id = `cnv-${randomUUID()}`;
  const stamp = new Date().toISOString();
  const state: ConversationState = { messagesSinceHold: 0, requestedFields: [], handoff: false, summaryShown: false };
  run("INSERT INTO conversations (id,clinic_id,patient_id,language,state_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", [id, clinicId, null, language, JSON.stringify(state), stamp, stamp]);
  return getConversation(clinicId, id)!;
}

export function getConversation(clinicId: string, id: string): Conversation | undefined {
  const row = one("SELECT * FROM conversations WHERE clinic_id = ? AND id = ?", [clinicId, id]);
  if (!row) return undefined;
  return {
    id: s(row.id), clinicId: s(row.clinic_id), patientId: row.patient_id ? s(row.patient_id) : undefined,
    language: s(row.language) as Lang, state: parse<ConversationState>(row.state_json, { messagesSinceHold: 0, requestedFields: [], handoff: false, summaryShown: false }),
    createdAt: s(row.created_at), updatedAt: s(row.updated_at),
  };
}

export function updateConversation(clinicId: string, id: string, patch: { language?: Lang; patientId?: string; state?: ConversationState }): Conversation {
  const sets: string[] = [];
  const values: Param[] = [];
  if (patch.language) { sets.push("language = ?"); values.push(patch.language); }
  if (patch.patientId !== undefined) { sets.push("patient_id = ?"); values.push(patch.patientId); }
  if (patch.state) { sets.push("state_json = ?"); values.push(JSON.stringify(patch.state)); }
  if (sets.length) {
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id, clinicId);
    run(`UPDATE conversations SET ${sets.join(", ")} WHERE id = ? AND clinic_id = ?`, values);
  }
  return getConversation(clinicId, id)!;
}

export function addMessage(clinicId: string, conversationId: string, role: "user" | "assistant" | "system", content: string): void {
  run("INSERT INTO messages (id,clinic_id,conversation_id,role,content,created_at) VALUES (?,?,?,?,?,?)", [`msg-${randomUUID()}`, clinicId, conversationId, role, content, new Date().toISOString()]);
  run("DELETE FROM messages WHERE conversation_id = ? AND id NOT IN (SELECT id FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 30)", [conversationId, conversationId]);
}

export function listMessages(clinicId: string, conversationId: string): Array<{ role: "user" | "assistant"; content: string }> {
  return all("SELECT role, content FROM messages WHERE clinic_id = ? AND conversation_id = ? ORDER BY created_at", [clinicId, conversationId])
    .filter((row) => s(row.role) !== "system")
    .map((row) => ({ role: s(row.role) as "user" | "assistant", content: s(row.content) }));
}

export function getDashboardStats(clinicId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const scalar = (sql: string, params: Param[] = []): number => n(one(sql, params)?.value);
  return {
    doctors: scalar("SELECT COUNT(*) AS value FROM doctors WHERE clinic_id = ? AND active = 1", [clinicId]),
    services: scalar("SELECT COUNT(*) AS value FROM services WHERE clinic_id = ? AND active = 1", [clinicId]),
    patients: scalar("SELECT COUNT(*) AS value FROM patients WHERE clinic_id = ?", [clinicId]),
    today: scalar("SELECT COUNT(*) AS value FROM appointments WHERE clinic_id = ? AND date = ? AND status NOT IN ('cancelled')", [clinicId, today]),
    confirmed: scalar("SELECT COUNT(*) AS value FROM appointments WHERE clinic_id = ? AND status = 'confirmed'", [clinicId]),
    held: scalar("SELECT COUNT(*) AS value FROM appointments WHERE clinic_id = ? AND status = 'held'", [clinicId]),
    revenueCents: scalar("SELECT COALESCE(SUM(amount_cents),0) AS value FROM appointments WHERE clinic_id = ? AND payment_status = 'paid'", [clinicId]),
    refundsCents: scalar("SELECT COALESCE(SUM(amount_cents),0) AS value FROM appointments WHERE clinic_id = ? AND refund_status = 'refunded'", [clinicId]),
    handoff: scalar("SELECT COUNT(*) AS value FROM conversations WHERE clinic_id = ? AND json_extract(state_json,'$.handoff') = 1", [clinicId]),
  };
}

export function getDailyOverview(clinicId: string, days = 7): Array<{ date: string; booked: number; confirmed: number; cancelled: number }> {
  const rows = all(
    `SELECT date,
       SUM(CASE WHEN status != 'cancelled' THEN 1 ELSE 0 END) AS booked,
       SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
       SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
     FROM appointments WHERE clinic_id = ? AND date >= date('now', ?) GROUP BY date ORDER BY date`,
    [clinicId, `-${days} days`],
  );
  return rows.map((row) => ({ date: s(row.date), booked: n(row.booked), confirmed: n(row.confirmed), cancelled: n(row.cancelled) }));
}

export function getSlotSuggestions(clinicId: string, limit = 12): SlotSuggestion[] {
  expireHolds(clinicId);
  const doctors = listDoctors(clinicId);
  const suggestions: SlotSuggestion[] = [];
  const dates: string[] = [];
  for (let offset = 1; offset <= 14; offset += 1) {
    const date = new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    dates.push(date);
  }
  for (const date of dates) {
    for (const doctor of doctors) {
      if (!doctor.workingDays.includes(new Date(`${date}T12:00:00`).getDay())) continue;
      const [time] = getAvailableSlots(clinicId, doctor.id, date);
      if (time) suggestions.push({ doctorId: doctor.id, doctorName: doctor.name, serviceId: listServices(clinicId, doctor.id)[0]?.id || "", date, time });
      if (suggestions.length >= limit) return suggestions;
    }
  }
  return suggestions;
}
