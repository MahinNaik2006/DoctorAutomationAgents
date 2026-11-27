"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  portalFetch,
  type PortalAppointment,
  type PortalDoctor,
  type PortalReport,
  type PortalReportPatient,
  type PortalReportSummary,
  type PortalSession,
} from "./portal";

type AvailabilityRule = {
  id: string;
  type: string;
  date_from: string;
  date_to: string;
  weekday: number | null;
  start_time: string;
  end_time: string;
  reason: string;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REPORT_TYPES = ["lab", "imaging", "surgery", "inspection", "consultation"];
const REPORT_STATUSES = ["ordered", "pending_review", "reviewed", "planned", "scheduled", "completed", "cancelled"];
const REPORT_PRIORITIES = ["routine", "high", "urgent"];

export default function DoctorDashboard() {
  const router = useRouter();
  const [session, setSession] = useState<PortalSession | null>(null);
  const [doctor, setDoctor] = useState<PortalDoctor | null>(null);
  const [rules, setRules] = useState<AvailabilityRule[]>([]);
  const [appointments, setAppointments] = useState<PortalAppointment[]>([]);
  const [reports, setReports] = useState<PortalReport[]>([]);
  const [reportPatients, setReportPatients] = useState<PortalReportPatient[]>([]);
  const [reportSummary, setReportSummary] = useState<PortalReportSummary>({ total: 0, pending: 0, surgeries: 0, inspections: 0, urgent: 0 });
  const [reportFilterPatient, setReportFilterPatient] = useState("");
  const [reportFilterType, setReportFilterType] = useState("");
  const [reportFilterStatus, setReportFilterStatus] = useState("");
  const [reportPatientId, setReportPatientId] = useState("");
  const [reportType, setReportType] = useState("lab");
  const [reportTitle, setReportTitle] = useState("");
  const [reportSummaryText, setReportSummaryText] = useState("");
  const [reportFindings, setReportFindings] = useState("");
  const [reportPlan, setReportPlan] = useState("");
  const [reportStatus, setReportStatus] = useState("ordered");
  const [reportPriority, setReportPriority] = useState("routine");
  const [reportDueDate, setReportDueDate] = useState("");
  const [expandedReport, setExpandedReport] = useState("");
  const [days, setDays] = useState<number[]>([]);
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("18:00");
  const [lunchStart, setLunchStart] = useState("");
  const [lunchEnd, setLunchEnd] = useState("");
  const [slotMinutes, setSlotMinutes] = useState(30);
  const [ruleType, setRuleType] = useState("blocked");
  const [ruleFrom, setRuleFrom] = useState("");
  const [ruleTo, setRuleTo] = useState("");
  const [ruleWeekday, setRuleWeekday] = useState("");
  const [ruleStart, setRuleStart] = useState("");
  const [ruleEnd, setRuleEnd] = useState("");
  const [ruleReason, setRuleReason] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [clearingId, setClearingId] = useState("");
  const [liveStatus, setLiveStatus] = useState("connecting");
  const [liveMessage, setLiveMessage] = useState("Waiting for phone and website updates");

  const load = useCallback(async () => {
    const [timings, bookings, reportData] = await Promise.all([
      portalFetch<{ doctor: PortalDoctor; availability: AvailabilityRule[] }>("/api/portal/doctor/timings"),
      portalFetch<{ appointments: PortalAppointment[] }>("/api/portal/bookings"),
      portalFetch<{ reports: PortalReport[]; patients: PortalReportPatient[]; summary: PortalReportSummary }>("/api/portal/doctor/reports"),
    ]);
    setDoctor(timings.doctor);
    setRules(timings.availability);
    setAppointments(bookings.appointments);
    setReports(reportData.reports);
    setReportPatients(reportData.patients);
    setReportSummary(reportData.summary);
    setReportPatientId((current) => current || reportData.patients[0]?.id || "");
    setDays(timings.doctor.workingDays);
    setStartTime(timings.doctor.startTime);
    setEndTime(timings.doctor.endTime);
    setLunchStart(timings.doctor.lunchStart);
    setLunchEnd(timings.doctor.lunchEnd);
    setSlotMinutes(timings.doctor.slotMinutes);
  }, []);

  useEffect(() => {
    portalFetch<PortalSession>("/api/portal/session")
      .then((data) => {
        if (data.type !== "doctor") {
          router.replace("/doctor/login");
          return;
        }
        setSession(data);
        return load();
      })
      .catch(() => router.replace("/doctor/login"));
  }, [load, router]);

  useEffect(() => {
    if (!session) return;
    const source = new EventSource("/api/py/api/events/stream");
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    source.onopen = () => setLiveStatus("connected");
    source.onerror = () => setLiveStatus("reconnecting");
    source.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data) as { type: string; payload: Record<string, unknown> };
        const eventDoctorId = String(event.payload.doctorId ?? "");
        const myDoctorId = session.user.doctorId ?? "";
        if (event.type.startsWith("appointment") && eventDoctorId && myDoctorId && eventDoctorId !== myDoctorId) return;
        const labels: Record<string, string> = {
          appointment_booked: "New appointment",
          appointment_confirmed: "Appointment confirmed",
          appointment_cancelled: "Appointment cancelled",
          appointment_cleared: "Appointment cleared",
          report_created: "New report",
          report_updated: "Report updated",
          voice_request: "Phone voice request",
        };
        const label = event.type === "appointment_booked" && event.payload.source === "phone"
          ? "Phone booking received"
          : labels[event.type];
        if (!label) return;
        const detail = event.payload.title ?? event.payload.intent ?? event.payload.appointmentId ?? "";
        setLiveMessage(`${label}${detail ? ` · ${String(detail)}` : ""} · ${new Date().toLocaleTimeString()}`);
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => void load(), 200);
      } catch {
        return;
      }
    };
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      source.close();
    };
  }, [load, session]);

  async function saveTimings(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await portalFetch("/api/portal/doctor/timings", {
        method: "PUT",
        body: JSON.stringify({ workingDays: days, startTime, endTime, lunchStart, lunchEnd, slotMinutes }),
      });
      setNotice("Your timings are saved. Patients can now see the updated slots.");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addRule(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await portalFetch("/api/portal/doctor/availability", {
        method: "POST",
        body: JSON.stringify({
          type: ruleType,
          dateFrom: ruleFrom,
          dateTo: ruleTo || ruleFrom,
          weekday: ruleWeekday === "" ? null : Number(ruleWeekday),
          startTime: ruleStart,
          endTime: ruleEnd,
          reason: ruleReason,
        }),
      });
      setRuleFrom("");
      setRuleTo("");
      setRuleReason("");
      setNotice("Availability override added.");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteRule(id: string) {
    try {
      await portalFetch(`/api/portal/doctor/availability/${encodeURIComponent(id)}`, { method: "DELETE" });
      setRules((current) => current.filter((rule) => rule.id !== id));
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function clearAppointment(id: string) {
    if (!window.confirm("Clear this appointment from your workspace?")) return;
    setClearingId(id);
    setError("");
    try {
      await portalFetch(`/api/portal/bookings/${encodeURIComponent(id)}/clear`, { method: "POST" });
      setNotice("Appointment cleared from your workspace.");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setClearingId("");
    }
  }

  async function createReport(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await portalFetch("/api/portal/doctor/reports", {
        method: "POST",
        body: JSON.stringify({
          patientId: reportPatientId,
          type: reportType,
          title: reportTitle,
          summary: reportSummaryText,
          findings: reportFindings,
          plan: reportPlan,
          status: reportStatus,
          priority: reportPriority,
          dueDate: reportDueDate,
        }),
      });
      setReportTitle("");
      setReportSummaryText("");
      setReportFindings("");
      setReportPlan("");
      setReportDueDate("");
      setNotice("Patient report saved to the doctor dashboard.");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function updateReport(id: string, status: string) {
    try {
      await portalFetch(`/api/portal/doctor/reports/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice("Report status updated.");
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function logout() {
    await portalFetch("/api/portal/logout", { method: "POST", body: JSON.stringify({}) });
    router.replace("/doctor/login");
  }

  const visibleReports = reports.filter((item) =>
    (!reportFilterPatient || item.patient_id === reportFilterPatient) &&
    (!reportFilterType || item.type === reportFilterType) &&
    (!reportFilterStatus || item.status === reportFilterStatus)
  );

  return (
    <main>
      <nav className="nav">
        <Link className="brand" href="/">
          <span className="brand-mark">MB</span>
          <span>MediBook<span className="brand-accent">AI</span></span>
        </Link>
        <div className="nav-links">
          <Link href="/">Booking demo</Link>
          <Link href="/patient">Patient portal</Link>
          <button className="nav-link-button" onClick={logout}>Sign out</button>
        </div>
      </nav>
      <section className="portal-head">
        <span className="eyebrow">Doctor workspace</span>
        <h1>{session ? `Good day, ${session.user.name}` : "Loading your workspace…"}</h1>
        <p>{doctor ? `${doctor.specialty} · ${doctor.title || "Consultant"}` : "Set your availability so patients can book the right slot."}</p>
        <div className="live-sync">
          <span className={`live-dot ${liveStatus}`} />
          <span className="live-label">Live sync {liveStatus}</span>
          <span className="live-message">{liveMessage}</span>
        </div>
      </section>
      <section className="portal-grid">
        <form className="portal-card booking-card" onSubmit={saveTimings}>
          <h3>Weekly timings</h3>
          <p>Choose the days and hours patients can book. Changes apply to all future slots.</p>
          <label>Working days</label>
          <div className="day-pills">
            {DAYS.map((label, index) => (
              <button
                key={label}
                type="button"
                className={`day-pill ${days.includes(index) ? "selected" : ""}`}
                onClick={() => setDays((current) => current.includes(index) ? current.filter((day) => day !== index) : [...current, index])}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="form-row">
            <label>Start time<input type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} required /></label>
            <label>End time<input type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} required /></label>
          </div>
          <div className="form-row">
            <label>Lunch start<input type="time" value={lunchStart} onChange={(event) => setLunchStart(event.target.value)} /></label>
            <label>Lunch end<input type="time" value={lunchEnd} onChange={(event) => setLunchEnd(event.target.value)} /></label>
          </div>
          <label>Slot length (minutes)<input type="number" min={10} max={240} value={slotMinutes} onChange={(event) => setSlotMinutes(Number(event.target.value))} required /></label>
          <button className="primary portal-submit" type="submit" disabled={busy}>{busy ? "Saving…" : "Save timings"}</button>
        </form>

        <div className="portal-card booking-card">
          <h3>Date-specific blocks</h3>
          <p>Holidays, breaks or blocked ranges override your weekly timings.</p>
          <form onSubmit={addRule}>
            <div className="form-row">
              <label>Type
                <select value={ruleType} onChange={(event) => setRuleType(event.target.value)}>
                  <option value="blocked">Blocked</option>
                  <option value="break">Break</option>
                  <option value="holiday">Holiday</option>
                </select>
              </label>
              <label>Weekday (optional)
                <select value={ruleWeekday} onChange={(event) => setRuleWeekday(event.target.value)}>
                  <option value="">Any day</option>
                  {DAYS.map((label, index) => <option key={label} value={index}>{label}</option>)}
                </select>
              </label>
            </div>
            <div className="form-row">
              <label>From date<input type="date" value={ruleFrom} onChange={(event) => setRuleFrom(event.target.value)} required /></label>
              <label>To date<input type="date" value={ruleTo} onChange={(event) => setRuleTo(event.target.value)} /></label>
            </div>
            <div className="form-row">
              <label>From time<input type="time" value={ruleStart} onChange={(event) => setRuleStart(event.target.value)} /></label>
              <label>To time<input type="time" value={ruleEnd} onChange={(event) => setRuleEnd(event.target.value)} /></label>
            </div>
            <label>Reason<input value={ruleReason} onChange={(event) => setRuleReason(event.target.value)} placeholder="Conference, holiday…" /></label>
            <button className="ghost portal-submit" type="submit" disabled={busy}>Add override</button>
          </form>
          <div className="portal-list">
            {rules.length === 0 ? <p className="muted">No overrides yet.</p> : rules.map((rule) => (
              <div className="portal-list-row" key={rule.id}>
                <div>
                  <strong>{rule.type}</strong>
                  <small>{rule.date_from || `Every ${DAYS[rule.weekday ?? 0]}`}{rule.date_to && rule.date_to !== rule.date_from ? ` → ${rule.date_to}` : ""}{rule.start_time ? ` · ${rule.start_time}–${rule.end_time}` : ""} · {rule.reason || "No reason"}</small>
                </div>
                <button className="link-button" onClick={() => deleteRule(rule.id)}>Remove</button>
              </div>
            ))}
          </div>
        </div>

        <div className="portal-card booking-card portal-wide">
          <h3>Your appointments</h3>
          {appointments.length === 0 ? <p className="muted">No bookings yet. Publish your timings to get started.</p> : (
            <table>
              <thead><tr><th>Patient</th><th>When</th><th>Problem</th><th>Source</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {appointments.map((item) => (
                  <tr key={item.id}>
                    <td>{item.reason}</td>
                    <td>{item.date} · {item.time}</td>
                    <td>{item.service_name || "Consultation"}</td>
                    <td><span className={`source-tag ${item.source || "website"}`}>{item.source === "voice" ? "Phone" : "Website"}</span></td>
                    <td><span className={`status ${item.status}`}>{item.status}</span></td>
                    <td>
                      <button className="ghost" type="button" disabled={clearingId === item.id} onClick={() => void clearAppointment(item.id)}>
                        {clearingId === item.id ? "Clearing..." : "Clear"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="portal-card booking-card portal-wide report-dashboard">
          <div className="report-head">
            <div>
              <h3>Patient reports & follow-up care</h3>
              <p>Lab reports, imaging, surgery plans and inspections linked to your patients.</p>
            </div>
            <button className="ghost" type="button" onClick={load}>Refresh reports</button>
          </div>
          <div className="report-summary">
            <div className="report-stat"><strong>{reportSummary.total}</strong><span>Total reports</span></div>
            <div className="report-stat"><strong>{reportSummary.pending}</strong><span>Needs action</span></div>
            <div className="report-stat"><strong>{reportSummary.surgeries}</strong><span>Surgery plans</span></div>
            <div className="report-stat"><strong>{reportSummary.inspections}</strong><span>Inspections</span></div>
            <div className="report-stat urgent"><strong>{reportSummary.urgent}</strong><span>Priority</span></div>
          </div>
          <div className="report-toolbar">
            <label>Patient
              <select value={reportFilterPatient} onChange={(event) => setReportFilterPatient(event.target.value)}>
                <option value="">All patients</option>
                {reportPatients.map((patient) => <option key={patient.id} value={patient.id}>{patient.name} · {patient.phone}</option>)}
              </select>
            </label>
            <label>Report type
              <select value={reportFilterType} onChange={(event) => setReportFilterType(event.target.value)}>
                <option value="">All types</option>
                {REPORT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
              </select>
            </label>
            <label>Status
              <select value={reportFilterStatus} onChange={(event) => setReportFilterStatus(event.target.value)}>
                <option value="">All statuses</option>
                {REPORT_STATUSES.map((status) => <option key={status} value={status}>{status.replace("_", " ")}</option>)}
              </select>
            </label>
          </div>
          <div className="report-layout">
            <form className="report-form" onSubmit={createReport}>
              <h4>Add report or follow-up</h4>
              <label>Patient
                <select value={reportPatientId} onChange={(event) => setReportPatientId(event.target.value)} required>
                  <option value="">Choose patient</option>
                  {reportPatients.map((patient) => <option key={patient.id} value={patient.id}>{patient.name} · {patient.phone}</option>)}
                </select>
              </label>
              <div className="form-row">
                <label>Type
                  <select value={reportType} onChange={(event) => setReportType(event.target.value)}>
                    {REPORT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                  </select>
                </label>
                <label>Priority
                  <select value={reportPriority} onChange={(event) => setReportPriority(event.target.value)}>
                    {REPORT_PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                  </select>
                </label>
              </div>
              <label>Title<input value={reportTitle} onChange={(event) => setReportTitle(event.target.value)} placeholder="MRI spine, knee scope plan…" required /></label>
              <div className="form-row">
                <label>Status
                  <select value={reportStatus} onChange={(event) => setReportStatus(event.target.value)}>
                    {REPORT_STATUSES.map((status) => <option key={status} value={status}>{status.replace("_", " ")}</option>)}
                  </select>
                </label>
                <label>Due date<input type="date" value={reportDueDate} onChange={(event) => setReportDueDate(event.target.value)} /></label>
              </div>
              <label>Summary<textarea value={reportSummaryText} onChange={(event) => setReportSummaryText(event.target.value)} rows={2} /></label>
              <label>Findings<textarea value={reportFindings} onChange={(event) => setReportFindings(event.target.value)} rows={2} /></label>
              <label>Further surgery / inspection plan<textarea value={reportPlan} onChange={(event) => setReportPlan(event.target.value)} rows={2} /></label>
              <button className="primary portal-submit" type="submit" disabled={busy || !reportPatientId}>{busy ? "Saving…" : "Save report"}</button>
            </form>
            <div className="report-list">
              {visibleReports.length === 0 ? <p className="muted">No reports match these filters.</p> : visibleReports.map((item) => (
                <div className={`report-card ${expandedReport === item.id ? "open" : ""}`} key={item.id}>
                  <div className="report-card-head">
                    <div>
                      <span className={`report-pill ${item.type}`}>{item.type}</span>
                      <strong>{item.title}</strong>
                      <small>{item.patient_name} · {item.patient_phone}{item.appointment_date ? ` · ${item.appointment_date} ${item.appointment_time}` : ""}</small>
                    </div>
                    <span className={`status ${item.status}`}>{item.status.replace("_", " ")}</span>
                  </div>
                  <div className="report-meta">
                    <span className={`priority ${item.priority}`}>{item.priority}</span>
                    {item.due_date && <span>Due {item.due_date}</span>}
                    <button className="link-button" type="button" onClick={() => setExpandedReport(expandedReport === item.id ? "" : item.id)}>
                      {expandedReport === item.id ? "Hide details" : "View details"}
                    </button>
                  </div>
                  {expandedReport === item.id && (
                    <div className="report-details">
                      {item.summary && <p><strong>Summary:</strong> {item.summary}</p>}
                      {item.findings && <p><strong>Findings:</strong> {item.findings}</p>}
                      {item.plan && <p><strong>Plan:</strong> {item.plan}</p>}
                    </div>
                  )}
                  <label className="report-status-update">Update status
                    <select value={item.status} onChange={(event) => updateReport(item.id, event.target.value)}>
                      {REPORT_STATUSES.map((status) => <option key={status} value={status}>{status.replace("_", " ")}</option>)}
                    </select>
                  </label>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
      {notice && <div className="portal-notice notice success">{notice}</div>}
      {error && <div className="portal-notice notice error">{error}</div>}
    </main>
  );
}
