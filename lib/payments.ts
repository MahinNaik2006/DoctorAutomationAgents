import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import Stripe from "stripe";
import { appBaseUrl } from "./config";
import { getAppointment, getClinicById, listPayments, createPayment, updatePayment, updateAppointment, addAudit, getService, getPatientById } from "./db";
import { AppError } from "./errors";
import { getConnector as getBookingConnector } from "./connectors";
import { googleConnector } from "./connectors/google";
import { notifyAppointment } from "./notifications";
import type { Appointment, Clinic, PaymentMethod, PaymentProvider } from "./types";

function secret(): string {
  return process.env.OTP_SECRET || process.env.INTERNAL_API_TOKEN || "medibook-test-secret";
}

export function paymentToken(appointmentId: string): string {
  const payload = `${appointmentId}.${Date.now() + 20 * 60_000}`;
  const signature = createHmac("sha256", secret()).update(payload).digest("hex");
  return Buffer.from(`${payload}.${signature}`).toString("base64url");
}

function verifyPaymentToken(token: string): string {
  const decoded = Buffer.from(token, "base64url").toString("utf8");
  const parts = decoded.split(".");
  if (parts.length !== 3) throw new AppError("Invalid payment link.", 400, "invalid_token");
  const [id, expiry, signature] = parts;
  if (Number(expiry) < Date.now()) throw new AppError("This payment link expired.", 410, "expired_token");
  const expected = createHmac("sha256", secret()).update(`${id}.${expiry}`).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new AppError("Invalid payment link.", 400, "invalid_token");
  return id;
}

function stripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  return key && key.startsWith("sk_") ? new Stripe(key) : null;
}

export interface CheckoutResult {
  mode: PaymentProvider;
  checkoutUrl?: string;
  warning?: string;
  paid?: boolean;
  message?: string;
}

export async function createCheckout(
  clinic: Clinic,
  appointment: Appointment,
  method: PaymentMethod,
): Promise<CheckoutResult> {
  const current = getAppointment(clinic.id, appointment.id);
  if (!current) throw new AppError("Appointment not found.", 404);
  if (!["held", "awaiting_payment"].includes(current.status)) {
    throw new AppError("This appointment can no longer be paid for.", 409, "invalid_state");
  }
  if (current.paymentStatus === "paid") {
    return { mode: current.paymentProvider || "demo", paid: true, message: "Payment already verified." };
  }
  if (current.holdExpiresAt && new Date(current.holdExpiresAt).getTime() < Date.now()) {
    throw new AppError("Your slot hold expired. Please choose a new time.", 410, "hold_expired");
  }

  const service = getService(clinic.id, current.serviceId);
  if (current.amountCents === 0 && clinic.aiSettings.autoConfirmFree) {
    await confirmAppointment(clinic, current.id, undefined, "demo");
    return { mode: "demo", paid: true, message: "No payment required; appointment confirmed." };
  }

  const stripe = method === "demo" ? null : stripeClient();
  if (stripe) {
    try {
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        customer_email: getPatientById(clinic.id, current.patientId)?.email || undefined,
        line_items: [{
          price_data: {
            currency: current.currency,
            product_data: { name: `${service?.name || "Consultation"} — ${clinic.name}` },
            unit_amount: current.amountCents,
          },
          quantity: 1,
        }],
        allowed_payment_method_types: (method === "upi" ? ["upi", "card"] : ["card"]) as Array<"upi" | "card">,
        client_reference_id: current.id,
        metadata: { clinicId: clinic.id, appointmentId: current.id, serviceId: current.serviceId },
        success_url: `${appBaseUrl()}/payment/success?appointmentId=${current.id}&clinicId=${clinic.id}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appBaseUrl()}/payment/cancel?appointmentId=${current.id}&clinicId=${clinic.id}`,
        expires_at: Math.floor(Date.now() / 1000) + 20 * 60,
      });
      createPayment({
        id: `pay-${randomUUID()}`, clinicId: clinic.id, appointmentId: current.id, provider: "stripe",
        providerRef: session.id, amountCents: current.amountCents, currency: current.currency,
        status: "pending", mode: "test", method,
      });
      updateAppointment(clinic.id, current.id, { status: "awaiting_payment", paymentStatus: "pending", paymentProvider: "stripe", stripeSessionId: session.id });
      addAudit({ clinicId: clinic.id, actorType: "gateway", actorId: session.id, action: "checkout.created", entityType: "appointment", entityId: current.id, metadata: { method } });
      return { mode: "stripe", checkoutUrl: session.url || undefined };
    } catch (error) {
      const warning = `Stripe checkout failed (${(error as Error).message.slice(0, 100)}). Use labelled demo payment instead.`;
      addAudit({ clinicId: clinic.id, actorType: "gateway", actorId: current.id, action: "checkout.failed", entityType: "appointment", entityId: current.id, metadata: { error: (error as Error).message.slice(0, 200) } });
      return { ...createDemoCheckout(clinic, current, method), warning };
    }
  }

  const warning = method === "demo" || !process.env.STRIPE_SECRET_KEY
    ? "Sandbox demo payment — no real charge is made."
    : "Stripe is not configured; sandbox demo payment is used.";
  return { ...createDemoCheckout(clinic, current, method), warning };
}

function createDemoCheckout(clinic: Clinic, appointment: Appointment, method: PaymentMethod): CheckoutResult {
  const ref = `demo_${randomUUID()}`;
  createPayment({
    id: `pay-${randomUUID()}`, clinicId: clinic.id, appointmentId: appointment.id, provider: "demo",
    providerRef: ref, amountCents: appointment.amountCents, currency: appointment.currency,
    status: "pending", mode: "demo", method,
  });
  updateAppointment(clinic.id, appointment.id, { status: "awaiting_payment", paymentStatus: "pending", paymentProvider: "demo" });
  const token = paymentToken(appointment.id);
  return {
    mode: "demo",
    checkoutUrl: `${appBaseUrl()}/pay/demo?appointmentId=${encodeURIComponent(appointment.id)}&clinicId=${encodeURIComponent(clinic.id)}&token=${encodeURIComponent(token)}`,
    warning: "Sandbox demo payment — no real charge is made.",
  };
}

export type DemoOutcome = "success" | "failure" | "pending" | "timeout" | "duplicate";

export async function confirmDemoPayment(clinicId: string, appointmentIdFromToken: string, token: string, outcome: DemoOutcome): Promise<Appointment> {
  const verifiedId = verifyPaymentToken(token);
  if (verifiedId !== appointmentIdFromToken) throw new AppError("Payment link does not match the appointment.", 400);
  const clinic = getClinicById(clinicId);
  if (!clinic) throw new AppError("Clinic not found.", 404);
  const appointment = getAppointment(clinicId, verifiedId);
  if (!appointment) throw new AppError("Appointment not found.", 404);
  const payment = listPayments(clinicId).find((item) => item.appointmentId === verifiedId && item.provider === "demo");
  if (!payment) throw new AppError("Payment session not found.", 404);

  if (payment.status === "paid" && appointment.paymentStatus === "paid") {
    return appointment;
  }
  if (outcome === "duplicate") {
    if (appointment.paymentStatus !== "paid") throw new AppError("Duplicate payment detected without a prior success.", 409, "duplicate_payment");
    return appointment;
  }
  if (outcome === "success") {
    updatePayment(clinicId, payment.id, { status: "paid" });
    return confirmAppointment(clinic, verifiedId, payment.providerRef, "demo");
  }
  if (outcome === "pending") {
    updatePayment(clinicId, payment.id, { status: "pending" });
    return updateAppointment(clinicId, verifiedId, { paymentStatus: "pending", status: "awaiting_payment" });
  }
  updatePayment(clinicId, payment.id, { status: "failed", failureReason: outcome });
  if (outcome === "timeout") {
    return updateAppointment(clinicId, verifiedId, { status: "cancelled", cancellationReason: "payment_timeout", cancelledAt: new Date().toISOString(), paymentStatus: "failed" });
  }
  return updateAppointment(clinicId, verifiedId, { status: "cancelled", cancellationReason: "payment_failed", cancelledAt: new Date().toISOString(), paymentStatus: "failed" });
}

export async function confirmAppointment(clinic: Clinic, appointmentId: string, paymentRef?: string, provider: PaymentProvider = "stripe"): Promise<Appointment> {
  const appointment = getAppointment(clinic.id, appointmentId);
  if (!appointment) throw new AppError("Appointment not found.", 404);
  if (appointment.paymentStatus === "paid" && appointment.status === "confirmed") return appointment;
  const updated = updateAppointment(clinic.id, appointmentId, {
    status: "confirmed", paymentStatus: "paid", confirmedAt: new Date().toISOString(),
    paymentProvider: provider, paymentIntentId: paymentRef, holdExpiresAt: null,
  });
  try {
    const connector = getBookingConnector(clinic.connectorId);
    const result = await connector.confirmAppointment({ clinic }, updated);
    if (result.externalId) updateAppointment(clinic.id, appointmentId, { externalAppointmentId: result.externalId });
    if (result.warning) addAudit({ clinicId: clinic.id, actorType: "system", actorId: appointmentId, action: "connector.warning", entityType: "appointment", entityId: appointmentId, metadata: { warning: result.warning } });
  } catch (error) {
    addAudit({ clinicId: clinic.id, actorType: "system", actorId: appointmentId, action: "connector.failed", entityType: "appointment", entityId: appointmentId, metadata: { error: (error as Error).message.slice(0, 200) } });
  }
  try {
    const calendar = await googleConnector.syncAppointment({ clinic, appointment: updated });
    if (!calendar.simulated && calendar.externalId) {
      updateAppointment(clinic.id, appointmentId, { calendarEventId: calendar.externalId });
    }
  } catch (error) {
    addAudit({ clinicId: clinic.id, actorType: "system", actorId: appointmentId, action: "calendar.failed", entityType: "appointment", entityId: appointmentId, metadata: { error: (error as Error).message.slice(0, 200) } });
  }
  await notifyAppointment(clinic, updated, "booked");
  addAudit({ clinicId: clinic.id, actorType: "gateway", actorId: appointmentId, action: "appointment.confirmed", entityType: "appointment", entityId: appointmentId, metadata: { provider } });
  return getAppointment(clinic.id, appointmentId)!;
}

export async function handleStripeWebhook(payload: string, signature: string): Promise<{ received: boolean; clinicId?: string }> {
  const key = process.env.STRIPE_WEBHOOK_SECRET;
  const stripe = stripeClient();
  if (!stripe || !key) throw new AppError("Stripe webhook is not configured.", 503, "webhook_unavailable");
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, signature, key);
  } catch {
    throw new AppError("Invalid Stripe signature.", 400, "invalid_signature");
  }
  const object = event.data.object as Stripe.Checkout.Session | Stripe.PaymentIntent;
  const metadata = (object as Stripe.Checkout.Session).metadata || {};
  const clinicId = metadata.clinicId || "";
  const clinic = clinicId ? getClinicById(clinicId) : undefined;
  if (!clinic) return { received: true };

  try {
    await stripeCheckoutEvent(clinic, event, object as Stripe.Checkout.Session);
  } catch (error) {
    if ((error as AppError).code !== "duplicate_payment") throw error;
  }
  return { received: true, clinicId };
}

async function stripeCheckoutEvent(clinic: Clinic, event: Stripe.Event, session: Stripe.Checkout.Session): Promise<void> {
  const appointmentId = session.metadata?.appointmentId || "";
  if (!appointmentId) return;
  const appointment = getAppointment(clinic.id, appointmentId);
  if (!appointment) return;

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (session.payment_status !== "paid") {
      updateAppointment(clinic.id, appointmentId, { paymentStatus: "pending", status: "awaiting_payment" });
      return;
    }
    const paymentRef = typeof session.payment_intent === "string" ? session.payment_intent : session.id;
    const localPayment = listPayments(clinic.id).find((item) => item.appointmentId === appointmentId && item.provider === "stripe");
    if (localPayment) updatePayment(clinic.id, localPayment.id, { status: "paid", providerRef: session.id });
    await confirmAppointment(clinic, appointmentId, paymentRef, "stripe");
    return;
  }

  if (event.type === "checkout.session.expired" || event.type === "payment_intent.payment_failed" || event.type === "checkout.session.async_payment_failed") {
    const localPayment = listPayments(clinic.id).find((item) => item.appointmentId === appointmentId && item.provider === "stripe");
    if (localPayment && localPayment.status !== "paid") updatePayment(clinic.id, localPayment.id, { status: "failed", failureReason: event.type });
    if (appointment.paymentStatus !== "paid") {
      updateAppointment(clinic.id, appointmentId, { status: "cancelled", paymentStatus: "failed", cancellationReason: event.type, cancelledAt: new Date().toISOString() });
    }
  }
}

export async function refundAppointment(clinic: Clinic, appointmentId: string, reason: string, actor = "admin"): Promise<Appointment> {
  const appointment = getAppointment(clinic.id, appointmentId);
  if (!appointment) throw new AppError("Appointment not found.", 404);
  if (appointment.paymentStatus !== "paid") throw new AppError("Only paid appointments can be refunded.", 409);
  if (appointment.refundStatus === "refunded") return appointment;
  if (appointment.status === "cancelled" && appointment.cancelledAt) {
    const hours = (Date.parse(appointment.date) - Date.parse(appointment.cancelledAt)) / 3_600_000;
    if (hours < clinic.policy.cancellationHours) {
      throw new AppError(`Cancellation is inside the ${clinic.policy.cancellationHours}-hour policy window.`, 409, "policy_blocked");
    }
  }
  const payments = listPayments(clinic.id).filter((item) => item.appointmentId === appointmentId);
  const payment = payments.find((item) => item.status === "paid");
  if (payment?.provider === "stripe") {
    const stripe = stripeClient();
    if (!stripe || !payment.providerRef) throw new AppError("Stripe is not configured for refunds.", 503);
    const session = await stripe.checkout.sessions.retrieve(payment.providerRef);
    if (typeof session.payment_intent !== "string") throw new AppError("No payment intent found for this session.", 409);
    await stripe.refunds.create({ payment_intent: session.payment_intent, reason: "requested_by_customer" });
  }
  if (payment) updatePayment(clinic.id, payment.id, { status: "refunded" });
  const updated = updateAppointment(clinic.id, appointmentId, { refundStatus: "refunded", paymentStatus: "refunded" });
  await notifyAppointment(clinic, updated, "cancelled");
  addAudit({ clinicId: clinic.id, actorType: actor === "admin" ? "admin" : "system", actorId: actor, action: "payment.refunded", entityType: "appointment", entityId: appointmentId, metadata: { reason } });
  return updated;
}

export function getStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET);
}

export function publicPaymentInfo(clinic: Clinic, appointment: Appointment) {
  return {
    amountCents: appointment.amountCents,
    currency: appointment.currency,
    provider: appointment.paymentProvider || "demo",
    status: appointment.paymentStatus,
    methods: clinic.policy.paymentMethods,
    testMode: clinic.paymentMode === "test",
  };
}