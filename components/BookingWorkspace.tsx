"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { dateLabel, formatMoney, timeLabel, upcomingDateKeys } from "@/lib/slots";
import { CONSENT_VERSION } from "@/lib/consent";
import type { BookingSummary, ChatResponse, Doctor, FaqItem, Lang, Service } from "@/lib/types";

export interface ClinicOption {
  id: string;
  slug: string;
  name: string;
  primaryColor: string;
  connector: string;
  mode: string;
}

interface Props {
  clinics: ClinicOption[];
  initialClinicId?: string;
  initialLanguage?: Lang;
  embedded?: boolean;
}

interface WidgetConfig {
  id: string;
  slug: string;
  name: string;
  primaryColor: string;
  welcomeMessage: string;
  languages: Lang[];
  timezone: string;
  currency: string;
  emergencyNumber: string;
  address: string;
  phone: string;
  widget: { title: string; subtitle: string; quickReplies: string[] };
  faq: FaqItem[];
  policy: { cancellationHours: number; refundDays: number; privacy: string; terms: string };
  ai: { configured: boolean; model: string };
  payments: { mode: string; methods: string[]; stripe: boolean };
  connector: string;
}

interface Catalog {
  doctors: Doctor[];
  services: Service[];
  connector: { label: string; mode: string; note: string; configured: boolean };
}

interface PatientForm {
  name: string;
  phone: string;
  email: string;
  reason: string;
  consent: boolean;
}

interface Notice {
  kind: "success" | "error";
  text: string;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function post<T>(url: string, body: Record<string, unknown>): Promise<T> {
  return api<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const emptyPatient: PatientForm = { name: "", phone: "", email: "", reason: "", consent: false };

export default function BookingWorkspace({
  clinics,
  initialClinicId,
  initialLanguage = "en",
  embedded = false,
}: Props) {
  const [clinicId, setClinicId] = useState(initialClinicId || clinics[0]?.id || "");
  const [language, setLanguage] = useState<Lang>(initialLanguage);
  const [config, setConfig] = useState<WidgetConfig | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [doctorId, setDoctorId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [date, setDate] = useState(upcomingDateKeys(14)[0] || "");
  const [time, setTime] = useState("");
  const [slots, setSlots] = useState<string[]>([]);
  const [patient, setPatient] = useState<PatientForm>(emptyPatient);
  const [messages, setMessages] = useState<ChatResponse["history"]>([]);
  const [conversationId, setConversationId] = useState("");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [emergency, setEmergency] = useState(false);
  const [otpChallengeId, setOtpChallengeId] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [devCode, setDevCode] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [summary, setSummary] = useState<BookingSummary | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState("");
  const [paymentMode, setPaymentMode] = useState<"stripe" | "demo" | undefined>();
  const [appointments, setAppointments] = useState<BookingSummary[]>([]);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const clinicQuery = clinicId ? `?clinicId=${encodeURIComponent(clinicId)}` : "";

  const loadConfig = useCallback(async () => {
    if (!clinicId) return;
    const [widget, items] = await Promise.all([
      api<WidgetConfig>(`/api/widget/config${clinicQuery}`),
      api<Catalog>(`/api/catalog${clinicQuery}`),
    ]);
    setConfig(widget);
    setCatalog(items);
    const firstDoctor = items.doctors[0]?.id || "";
    const firstService = items.services[0]?.id || "";
    setDoctorId(firstDoctor);
    setServiceId(firstService);
    setDate(upcomingDateKeys(14)[0] || "");
    setTime("");
    setSummary(null);
    setCheckoutUrl("");
    setPaymentMode(undefined);
    setConversationId("");
    setVerificationToken("");
    setOtpChallengeId("");
    setPatient(emptyPatient);
    setAppointments([]);
    setEmergency(false);
    setMessages([{ role: "assistant", content: widget.welcomeMessage }]);
    setNotice(null);
  }, [clinicId, clinicQuery]);

  useEffect(() => {
    let cancelled = false;
    void loadConfig().catch((error: Error) => {
      if (!cancelled) setNotice({ kind: "error", text: error.message });
    });
    return () => {
      cancelled = true;
    };
  }, [loadConfig]);

  useEffect(() => {
    let cancelled = false;
    async function loadSlots() {
      if (!doctorId || !date) {
        setSlots([]);
        return;
      }
      try {
        const data = await api<{ slots: string[] }>(`/api/slots${clinicQuery}&doctorId=${encodeURIComponent(doctorId)}&date=${encodeURIComponent(date)}`);
        if (!cancelled) setSlots(data.slots || []);
      } catch {
        if (!cancelled) setSlots([]);
      }
    }
    void loadSlots();
    return () => {
      cancelled = true;
    };
  }, [clinicQuery, doctorId, date]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const loadAppointments = useCallback(async () => {
    if (!verificationToken || !patient.phone) return;
    try {
      const data = await api<{ appointments: BookingSummary[] }>(
        `/api/appointments${clinicQuery}&phone=${encodeURIComponent(patient.phone)}&token=${encodeURIComponent(verificationToken)}`,
      );
      setAppointments(data.appointments || []);
    } catch {
      setAppointments([]);
    }
  }, [clinicQuery, patient.phone, verificationToken]);

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  function handleChatResult(data: ChatResponse) {
    setMessages(data.history?.length ? data.history : [{ role: "assistant", content: data.reply }]);
    setConversationId(data.conversationId);
    setLanguage(data.language);
    setEmergency(data.emergency);
    if (data.otp?.challengeId) {
      setOtpChallengeId(data.otp.challengeId);
      setDevCode(data.otp.devCode || "");
    }
    if (data.summary) {
      setSummary(data.summary);
      setCheckoutUrl(data.checkoutUrl || "");
      setPaymentMode(data.paymentMode);
    }
    if (data.warning) setNotice({ kind: "error", text: data.warning });
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    const message = input.trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);
    setNotice(null);
    setMessages((current) => [...current, { role: "user", content: message }]);
    try {
      const data = await post<ChatResponse>(`/api/chat${clinicQuery}`, {
        conversationId: conversationId || undefined,
        message,
        language,
        verificationToken: verificationToken || undefined,
        patient: { name: patient.name, phone: patient.phone, email: patient.email, reason: patient.reason },
      });
      handleChatResult(data);
    } catch (error) {
      setMessages((current) => [...current, { role: "assistant", content: (error as Error).message }]);
    } finally {
      setBusy(false);
    }
  }

  async function requestOtp() {
    if (!patient.phone.trim()) {
      setNotice({ kind: "error", text: "Enter your mobile number first." });
      return;
    }
    setBusy(true);
    try {
      const data = await post<{ challengeId: string; devCode?: string; warning?: string }>(`/api/otp/request${clinicQuery}`, {
        phone: patient.phone,
        language,
      });
      setOtpChallengeId(data.challengeId);
      setDevCode(data.devCode || "");
      setNotice({
        kind: "success",
        text: data.devCode ? `Test code: ${data.devCode}. ${data.warning || ""}`.trim() : data.warning || "Verification code sent.",
      });
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp() {
    if (!otpChallengeId || !otpCode.trim()) {
      setNotice({ kind: "error", text: "Request a code and enter it first." });
      return;
    }
    if (!patient.consent) {
      setNotice({ kind: "error", text: "Accept the consent statement before verifying." });
      return;
    }
    setBusy(true);
    try {
      const data = await post<{ verificationToken: string }>(`/api/otp/verify${clinicQuery}`, {
        challengeId: otpChallengeId,
        phone: patient.phone,
        code: otpCode,
        name: patient.name,
        email: patient.email,
        language,
        consent: patient.consent,
      });
      setVerificationToken(data.verificationToken);
      setOtpCode("");
      setDevCode("");
      setNotice({ kind: "success", text: "Number verified. You can now reserve a slot." });
      void loadAppointments();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function reserveSlot() {
    if (!verificationToken) {
      setNotice({ kind: "error", text: "Verify your mobile number first." });
      return;
    }
    if (!patient.consent) {
      setNotice({ kind: "error", text: "Please accept the consent statement." });
      return;
    }
    if (!doctorId || !serviceId || !date || !time) {
      setNotice({ kind: "error", text: "Choose a doctor, service, date and time." });
      return;
    }
    setBusy(true);
    setNotice(null);
    setMessages((current) => [
      ...current,
      { role: "user", content: `Reserve ${timeLabel(time, language)} on ${dateLabel(date, language)}.` },
    ]);
    try {
      const data = await post<ChatResponse>(`/api/chat${clinicQuery}`, {
        conversationId: conversationId || undefined,
        message: `Reserve this slot for ${patient.reason || "a consultation"}.`,
        language,
        verificationToken,
        intent: "hold",
        selection: { doctorId, serviceId, date, time },
        patient: { name: patient.name, phone: patient.phone, email: patient.email, reason: patient.reason, consent: true },
      });
      handleChatResult(data);
      if (data.summary) setNotice({ kind: "success", text: "Slot held. Review the summary, then continue to payment." });
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function goToPayment() {
    if (!summary) return;
    setBusy(true);
    try {
      const data = await post<{ checkoutUrl?: string; mode: "stripe" | "demo"; paid?: boolean; warning?: string }>(
        `/api/payments/checkout${clinicQuery}`,
        {
          appointmentId: summary.appointmentId,
          verificationToken,
          phone: patient.phone,
          method: config?.payments.methods.includes("demo") ? "demo" : "card",
        },
      );
      if (data.paid) {
        setNotice({ kind: "success", text: "No payment was required. Appointment confirmed." });
        void loadAppointments();
      } else if (data.checkoutUrl) {
        setCheckoutUrl(data.checkoutUrl);
        setPaymentMode(data.mode);
        window.location.assign(data.checkoutUrl);
      }
      if (data.warning) setNotice({ kind: "success", text: data.warning });
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function cancelAppointment(appointmentId: string) {
    setBusy(true);
    try {
      await api(`/api/appointments/${appointmentId}${clinicQuery}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", verificationToken, phone: patient.phone, reason: "cancelled_by_patient" }),
      });
      setNotice({ kind: "success", text: "Appointment cancelled." });
      if (summary?.appointmentId === appointmentId) setSummary(null);
      void loadAppointments();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const activeClinic = clinics.find((item) => item.id === clinicId);
  const quickReplies = config?.widget.quickReplies || [];

  return (
    <div className={`workspace ${embedded ? "embedded" : ""}`}>
      {!embedded && (
        <div className="workspace-head">
          <div>
            <span className="eyebrow">Multi-clinic live demo</span>
            <h2>One assistant. Any booking backend.</h2>
          </div>
          <span className="chat-status">
            {config?.connector || activeClinic?.connector || "connector"} · {catalog?.connector.mode || activeClinic?.mode || "local"}
          </span>
        </div>
      )}

      <div className="clinic-tabs" role="tablist" aria-label="Demo clinic">
        {clinics.map((clinic) => (
          <button
            key={clinic.id}
            type="button"
            role="tab"
            aria-selected={clinic.id === clinicId}
            className={`clinic-tab ${clinic.id === clinicId ? "active" : ""}`}
            style={{ "--clinic-color": clinic.primaryColor } as CSSProperties}
            onClick={() => setClinicId(clinic.id)}
          >
            <span className="clinic-dot" />
            <span>
              <strong>{clinic.name}</strong>
              <small>{clinic.connector} connector · {clinic.mode}</small>
            </span>
          </button>
        ))}
      </div>

      <div className="workspace-grid">
        <section className="chat-card">
          <header className="chat-header">
            <div>
              <strong>{config?.widget.title || "MediBook assistant"}</strong>
              <span>{config?.widget.subtitle || "Appointments in under a minute"}</span>
            </div>
            <label className="language-select">
              <span className="sr-only">Language</span>
              <select value={language} onChange={(event) => setLanguage(event.target.value as Lang)}>
                {(config?.languages || ["en", "kn", "hi"]).map((lang) => (
                  <option key={lang} value={lang}>{lang === "en" ? "English" : lang === "kn" ? "ಕನ್ನಡ" : "हिन्दी"}</option>
                ))}
              </select>
            </label>
          </header>

          {emergency && (
            <div className="emergency-card">
              <strong>{config?.emergencyNumber || "112"}</strong>
              <p>This may be an emergency. Call local emergency services now. This assistant does not provide medical advice.</p>
              <a className="primary" href={`tel:${config?.emergencyNumber || "112"}`}>Call now</a>
            </div>
          )}

          <div className="chat-log" aria-live="polite">
            {messages.map((message, index) => (
              <div key={`${index}-${message.role}`} className={`bubble ${message.role}`}>
                {message.content}
              </div>
            ))}
            {busy && <div className="bubble assistant typing">Thinking…</div>}
            <div ref={chatEndRef} />
          </div>

          <div className="suggestion-strip">
            <span>Quick replies</span>
            <div className="suggestion-list">
              {quickReplies.map((reply) => (
                <button key={reply} type="button" onClick={() => setInput(reply)}>{reply}</button>
              ))}
            </div>
          </div>

          <form className="chat-input" onSubmit={sendMessage}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={config?.widget.title ? "Type your message…" : "Type your message…"}
              aria-label="Message to assistant"
            />
            <button type="submit" disabled={busy || !input.trim()}>Send</button>
          </form>
        </section>

        <aside className="booking-card">
          <h3>Reserve a slot</h3>
          <p className="muted">
            {catalog?.connector.note || "Real availability is checked in the database before any hold is created."}
          </p>

          <label>
            Full name
            <input value={patient.name} onChange={(event) => setPatient({ ...patient, name: event.target.value })} placeholder="Your name" />
          </label>
          <div className="form-row">
            <label>
              Mobile
              <input value={patient.phone} onChange={(event) => setPatient({ ...patient, phone: event.target.value })} placeholder="98765 43210" inputMode="tel" />
            </label>
            <label>
              Email
              <input type="email" value={patient.email} onChange={(event) => setPatient({ ...patient, email: event.target.value })} placeholder="you@example.com" />
            </label>
          </div>
          <label>
            Reason for visit
            <input value={patient.reason} onChange={(event) => setPatient({ ...patient, reason: event.target.value })} placeholder="Brief reason" />
          </label>

          <div className="otp-box">
            <div className="otp-head">
              <strong>Phone verification</strong>
              {verificationToken ? <span className="key-pill live">Verified</span> : <span className="key-pill demo">Required</span>}
            </div>
            {!verificationToken ? (
              <>
                <button className="otp-link" type="button" onClick={requestOtp} disabled={busy}>
                  {otpChallengeId ? "Resend code" : "Send verification code"}
                </button>
                {otpChallengeId && (
                  <div className="otp-verify">
                    <input value={otpCode} onChange={(event) => setOtpCode(event.target.value)} placeholder="6-digit code" inputMode="numeric" maxLength={6} />
                    <button type="button" onClick={verifyOtp} disabled={busy}>Verify</button>
                  </div>
                )}
                {devCode && <p className="fine-print">Test code: <strong>{devCode}</strong></p>}
              </>
            ) : (
              <p className="fine-print">Verified for this booking and payment.</p>
            )}
          </div>

          <label className="consent-label">
            <input type="checkbox" checked={patient.consent} onChange={(event) => setPatient({ ...patient, consent: event.target.checked })} />
            <span>I consent to the clinic storing these details to arrange and manage my appointment. ({CONSENT_VERSION})</span>
          </label>

          <div className="form-row">
            <label>
              Doctor
              <select value={doctorId} onChange={(event) => { setDoctorId(event.target.value); setTime(""); }}>
                {(catalog?.doctors || []).map((doctor) => (
                  <option key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.specialty}</option>
                ))}
              </select>
            </label>
            <label>
              Service
              <select value={serviceId} onChange={(event) => setServiceId(event.target.value)}>
                {(catalog?.services || []).map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name} · {formatMoney(service.feeCents, service.currency, language)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label>
            Date
            <select value={date} onChange={(event) => { setDate(event.target.value); setTime(""); }}>
              {upcomingDateKeys(14).map((key) => (
                <option key={key} value={key}>{dateLabel(key, language)}</option>
              ))}
            </select>
          </label>

          <div className="slot-grid">
            {slots.length === 0 && <span className="muted">No open slots on this date.</span>}
            {slots.map((slot) => (
              <button key={slot} type="button" className={`slot ${time === slot ? "selected" : ""}`} onClick={() => setTime(slot)}>
                {timeLabel(slot, language)}
              </button>
            ))}
          </div>

          <button className="primary full" type="button" onClick={reserveSlot} disabled={busy || !!summary}>
            {summary ? "Slot reserved" : "Reserve selected slot"}
          </button>

          {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}

          {summary && (
            <div className="summary-card">
              <strong>Review appointment</strong>
              <div><span>Doctor</span><b>{summary.doctorName}</b></div>
              <div><span>Service</span><b>{summary.serviceName}</b></div>
              <div><span>Date</span><b>{dateLabel(summary.date, language)} · {timeLabel(summary.time, language)}</b></div>
              <div><span>Fee</span><b>{formatMoney(summary.amountCents, summary.currency, language)}</b></div>
              <div><span>Status</span><b>{summary.status} · {summary.paymentStatus}</b></div>
              {checkoutUrl && <p className="fine-print">Checkout ready ({paymentMode || "demo"}).</p>}
              <button className="pay-button" type="button" onClick={goToPayment} disabled={busy || summary.paymentStatus === "paid"}>
                {summary.paymentStatus === "paid" ? "Paid" : "Continue to payment"}
              </button>
            </div>
          )}

          {appointments.length > 0 && (
            <div className="history-card">
              <strong>Your appointments</strong>
              {appointments.map((item) => (
                <div key={item.appointmentId} className="history-row">
                  <span>{dateLabel(item.date, language)} · {timeLabel(item.time, language)}</span>
                  <span className={`status ${item.status}`}>{item.status}</span>
                  {["held", "awaiting_payment", "confirmed"].includes(item.status) && (
                    <button type="button" onClick={() => cancelAppointment(item.appointmentId)}>Cancel</button>
                  )}
                </div>
              ))}
            </div>
          )}

          <p className="fine-print">
            {config?.policy.privacy || "Your details are used only for appointment management."} Cancel up to {config?.policy.cancellationHours || 4}h before the visit.
          </p>
        </aside>
      </div>
    </div>
  );
}
