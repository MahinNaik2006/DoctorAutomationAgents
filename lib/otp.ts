import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { addNotification, createVerification, getOtpChallenge, getPatientByPhone, normalizePhone, saveOtpChallenge, updateOtpChallenge, upsertPatient } from "./db";
import { AppError } from "./errors";
import { consentText } from "./consent";
import type { Clinic, Lang, OtpChallenge } from "./types";

const OTP_TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

function otpSecret(): string {
  return process.env.OTP_SECRET || process.env.INTERNAL_API_TOKEN || "medibook-test-secret";
}

export function hashOtp(code: string): string {
  return createHmac("sha256", otpSecret()).update(code).digest("hex");
}

export function hashVerificationToken(token: string): string {
  return createHmac("sha256", otpSecret()).update(token).digest("hex");
}

function devCodeAllowed(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.ALLOW_DEV_OTP === "true";
}

async function deliverOtp(clinic: Clinic, phone: string, code: string): Promise<boolean> {
  const url = process.env.NOTIFICATION_WEBHOOK_URL || "";
  if (!url || process.env.NOTIFICATION_PROVIDER !== "rest") return false;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(process.env.NOTIFICATION_WEBHOOK_TOKEN ? { "x-medibook-signature": createHmac("sha256", process.env.NOTIFICATION_WEBHOOK_TOKEN).update(code).digest("hex") } : {}) },
      body: JSON.stringify({ channel: "sms", to: phone, message: `${clinic.name}: your booking code is ${code}. Valid for 5 minutes.`, clinicId: clinic.id }),
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function requestOtp(clinic: Clinic, rawPhone: string): Promise<{
  challengeId: string; expiresAt: string; devCode?: string; warning?: string;
}> {
  const phone = normalizePhone(rawPhone);
  if (!/^\d{10}$/.test(phone)) throw new AppError("Enter a valid 10-digit mobile number.", 400, "invalid_phone");
  const id = `otp-${randomUUID()}`;
  const stamp = new Date().toISOString();
  const code = String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");
  const challenge: OtpChallenge = {
    id, clinicId: clinic.id, phone, purpose: "booking", codeHash: hashOtp(code),
    expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(), attempts: 0, status: "pending",
    lastSentAt: stamp, createdAt: stamp, updatedAt: stamp,
  };
  saveOtpChallenge(challenge);
  const delivered = await deliverOtp(clinic, phone, code);
  addNotification({
    clinicId: clinic.id, appointmentId: "", channel: "sms", template: "otp",
    status: delivered ? "sent" : devCodeAllowed() ? "simulated" : "failed",
    provider: delivered ? "rest" : "mock", payload: { to: phone, challengeId: id },
  });
  if (!delivered && !devCodeAllowed()) {
    throw new AppError("SMS delivery is not configured. Ask the clinic to enable an SMS provider.", 503, "otp_delivery_unavailable");
  }
  const result: { challengeId: string; expiresAt: string; devCode?: string; warning?: string } = {
    challengeId: id, expiresAt: challenge.expiresAt,
  };
  if (!delivered) {
    result.devCode = code;
    result.warning = "Test mode: no SMS provider is configured, so the code is shown here.";
  }
  return result;
}

export async function verifyOtp(clinic: Clinic, input: {
  challengeId: string; phone: string; code: string; name?: string; email?: string; language?: Lang; consent?: boolean;
}): Promise<{ verificationToken: string; patientId: string; returning: boolean; expiresAt: string }> {
  const phone = normalizePhone(input.phone);
  const challenge = getOtpChallenge(clinic.id, input.challengeId);
  if (!challenge || challenge.phone !== phone) throw new AppError("Verification request not found.", 404, "otp_not_found");
  if (new Date(challenge.expiresAt).getTime() < Date.now()) {
    updateOtpChallenge(clinic.id, challenge.id, { status: "expired" });
    throw new AppError("This code expired. Request a new one.", 410, "otp_expired");
  }
  if (challenge.status !== "pending") throw new AppError("This code was already used.", 409, "otp_used");
  if (challenge.attempts >= MAX_ATTEMPTS) throw new AppError("Too many incorrect attempts. Request a new code.", 429, "otp_locked");
  const candidate = String(input.code || "").replace(/\D/g, "");
  if (candidate.length !== 6) throw new AppError("Enter the 6-digit code.", 400, "otp_invalid");
  const expected = Buffer.from(challenge.codeHash, "hex");
  const actual = Buffer.from(hashOtp(candidate), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    updateOtpChallenge(clinic.id, challenge.id, { attempts: challenge.attempts + 1 });
    throw new AppError("Incorrect code. Please try again.", 401, "otp_invalid");
  }
  updateOtpChallenge(clinic.id, challenge.id, { status: "verified" });

  const language = input.language || "en";
  let patientId = "";
  let returning = false;
  if (input.consent === true) {
    const existingPatient = getPatientByPhone(clinic.id, phone);
    const patient = upsertPatient({
      clinicId: clinic.id, phone, name: input.name || existingPatient?.name || "Patient",
      email: input.email || "", language, consentVersion: "2026-01",
    });
    patientId = patient.id;
    returning = Boolean(existingPatient);
  }
  const token = randomBytes(32).toString("hex");
  const verification = createVerification(clinic.id, phone, patientId, hashVerificationToken(token));
  return { verificationToken: token, patientId, returning, expiresAt: verification.expiresAt };
}

export function consentMessage(language: Lang): string {
  return consentText(language);
}
