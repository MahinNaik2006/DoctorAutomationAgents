"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

interface Session {
  authenticated: boolean;
  user: { id: string; name: string; email: string; role: string } | null;
  clinicId: string | null;
  role: string | null;
  clinics: Array<{ id: string; name: string; slug: string }>;
}

interface Notice {
  kind: "success" | "error";
  text: string;
}

const RESOURCES = [
  "dashboard",
  "appointments",
  "doctors",
  "services",
  "availability",
  "patients",
  "staff",
  "policies",
  "faq",
  "widget",
  "ai",
  "logs",
  "notifications",
  "connectors",
] as const;

type Resource = (typeof RESOURCES)[number];

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function post<T>(url: string, body: Record<string, unknown>): Promise<T> {
  return json<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patch<T>(url: string, body: Record<string, unknown>): Promise<T> {
  return json<T>(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function renderValue(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export default function AdminConsole() {
  const [session, setSession] = useState<Session>({ authenticated: false, user: null, clinicId: null, role: null, clinics: [] });
  const [clinicId, setClinicId] = useState("");
  const [email, setEmail] = useState("admin@northstar.demo");
  const [password, setPassword] = useState("");
  const [resource, setResource] = useState<Resource>("dashboard");
  const [data, setData] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [adding, setAdding] = useState(false);
  const [addForm, setAddForm] = useState<Record<string, string>>({});
  const [editText, setEditText] = useState("");

  const loadSession = useCallback(async () => {
    try {
      const result = await json<Session>("/api/admin/auth");
      setSession(result);
      if (result.clinicId) setClinicId(result.clinicId);
      else if (result.clinics[0]) setClinicId(result.clinics[0].id);
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    }
  }, []);

  const loadResource = useCallback(async () => {
    if (!session.authenticated) return;
    setBusy(true);
    try {
      const result = await json<unknown>(`/api/admin/${resource}`);
      setData(result);
      if (["policies", "widget", "ai", "faq"].includes(resource)) setEditText(JSON.stringify(result, null, 2));
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }, [resource, session.authenticated]);

  useEffect(() => {
    const handle = window.setTimeout(() => void loadSession(), 0);
    return () => window.clearTimeout(handle);
  }, [loadSession]);

  useEffect(() => {
    const handle = window.setTimeout(() => void loadResource(), 0);
    return () => window.clearTimeout(handle);
  }, [loadResource]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const result = await post<Session>("/api/admin/auth", { action: "login", clinicId, email, password });
      setSession(result);
      setPassword("");
      setNotice({ kind: "success", text: `Signed in as ${result.user?.name || "clinic staff"}.` });
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await post("/api/admin/auth", { action: "logout" });
    setSession({ authenticated: false, user: null, clinicId: null, role: null, clinics: session.clinics });
    setData(null);
  }

  async function act(id: string, body: Record<string, unknown>) {
    setBusy(true);
    setNotice(null);
    try {
      await patch(`/api/admin/appointments?id=${encodeURIComponent(id)}`, body);
      setNotice({ kind: "success", text: "Appointment updated." });
      await loadResource();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await json(`/api/admin/${resource}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      setNotice({ kind: "success", text: "Record removed." });
      await loadResource();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const body: Record<string, unknown> = { ...addForm };
      if (resource === "doctors" || resource === "services") {
        body.workingDays = [1, 2, 3, 4, 5];
        body.slotMinutes = Number(addForm.slotMinutes || 30);
        body.durationMinutes = Number(addForm.durationMinutes || 30);
        body.feeCents = Number(addForm.feeCents || 0);
        body.telehealth = true;
        body.active = true;
      }
      await post(`/api/admin/${resource}`, body);
      setAddForm({});
      setAdding(false);
      setNotice({ kind: "success", text: "Record created." });
      await loadResource();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function saveConfig() {
    setBusy(true);
    try {
      const parsed = JSON.parse(editText) as Record<string, unknown>;
      await patch(`/api/admin/${resource}`, resource === "faq" ? { faq: parsed } : parsed);
      setNotice({ kind: "success", text: "Settings saved." });
      await loadResource();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function testNotification(channel: string) {
    try {
      const result = await post<{ status: string }>("/api/notifications/test", { channel });
      setNotice({ kind: "success", text: `Notification ${result.status}.` });
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    }
  }

  if (!session.authenticated) {
    return (
      <main className="admin">
        <section className="admin-hero">
          <span className="eyebrow">Clinic operations console</span>
          <h1>Sign in to manage your clinic</h1>
          <p>Each session is bound to one tenant. No cross-clinic data is visible.</p>
        </section>
        <section className="admin-panel">
          <form onSubmit={login} className="login-form">
            <label>
              Clinic
              <select value={clinicId} onChange={(event) => { setClinicId(event.target.value); setEmail(event.target.value ? `admin@${session.clinics.find((item) => item.id === event.target.value)?.slug || "northstar"}.demo` : email); }}>
                {session.clinics.map((clinic) => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}
              </select>
            </label>
            <label>
              Work email
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label>
              Password
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Demo@12345" />
            </label>
            <button className="primary" type="submit" disabled={busy}>Sign in</button>
          </form>
          {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}
          <p className="fine-print">Seed password is Demo@12345 unless SEED_ADMIN_PASSWORD was changed before first run.</p>
        </section>
      </main>
    );
  }

  const rows = asArray(data);
  const dashboard = data && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  const stats = dashboard?.stats && typeof dashboard.stats === "object" ? (dashboard.stats as Record<string, unknown>) : null;

  return (
    <main className="admin">
      <section className="admin-hero">
        <div className="admin-topbar">
          <div>
            <span className="eyebrow">Clinic operations console</span>
            <h1>{session.user?.name || "Clinic console"}</h1>
            <p>{session.clinics.find((item) => item.id === session.clinicId)?.name || "Clinic"} · {session.role} · tenant-isolated</p>
          </div>
          <button type="button" className="ghost dark-ghost" onClick={logout}>Sign out</button>
        </div>
      </section>

      {notice && <div className={`admin-notice notice ${notice.kind}`}>{notice.text}</div>}

      <nav className="admin-tabs">
        {RESOURCES.map((item) => (
          <button key={item} type="button" className={item === resource ? "active" : ""} onClick={() => { setResource(item); setAdding(false); }}>
            {item}
          </button>
        ))}
      </nav>

      {busy && <p className="admin-loading">Loading…</p>}

      {resource === "dashboard" && stats && (
        <section className="admin-stats">
          {Object.entries(stats).map(([key, value]) => (
            <div key={key}><strong>{renderValue(value)}</strong><span>{key}</span></div>
          ))}
        </section>
      )}

      <section className="admin-panel">
        <div className="admin-panel-head">
          <h2>{resource}</h2>
          {(resource === "doctors" || resource === "services" || resource === "staff" || resource === "availability") && (
            <button type="button" className="primary" onClick={() => setAdding((value) => !value)}>{adding ? "Close" : "Add"}</button>
          )}
          {(resource === "policies" || resource === "widget" || resource === "ai" || resource === "faq") && (
            <button type="button" className="primary" onClick={saveConfig} disabled={busy}>Save</button>
          )}
          {resource === "notifications" && (
            <button type="button" className="primary" onClick={() => testNotification("sms")}>Send test SMS</button>
          )}
        </div>

        {adding && (
          <form className="admin-add-form" onSubmit={create}>
            {(resource === "doctors" ? ["name", "specialty", "title", "startTime", "endTime", "connectorId"] :
              resource === "services" ? ["name", "description", "feeCents", "durationMinutes", "currency"] :
              resource === "staff" ? ["name", "email", "password", "role"] :
              ["doctorId", "type", "dateFrom", "dateTo", "startTime", "endTime", "reason"]).map((field) => (
                <label key={field}>
                  {field}
                  <input value={addForm[field] || ""} onChange={(event) => setAddForm({ ...addForm, [field]: event.target.value })} />
                </label>
              ))}
            <button className="primary" type="submit" disabled={busy}>Create</button>
          </form>
        )}

        {(resource === "policies" || resource === "widget" || resource === "ai" || resource === "faq") ? (
          <textarea className="admin-editor" value={editText} onChange={(event) => setEditText(event.target.value)} spellCheck={false} />
        ) : rows.length > 0 ? (
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  {Object.keys(rows[0] as Record<string, unknown>).slice(0, 8).map((key) => <th key={key}>{key}</th>)}
                  <th>actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const record = row as Record<string, unknown>;
                  const id = text(record.id || record.appointmentId);
                  return (
                    <tr key={id || index}>
                      {Object.keys(rows[0] as Record<string, unknown>).slice(0, 8).map((key) => (
                        <td key={key}>{renderValue(record[key])}</td>
                      ))}
                      <td>
                        <div className="row-actions">
                          {resource === "appointments" && (
                            <>
                              {record.status !== "confirmed" && <button type="button" onClick={() => act(id, { action: "confirm" })}>Confirm</button>}
                              {record.paymentStatus === "paid" && <button type="button" onClick={() => act(id, { action: "refund", reason: "staff_refund" })}>Refund</button>}
                              {text(record.status) !== "cancelled" && <button type="button" onClick={() => act(id, { action: "cancel", reason: "cancelled_by_clinic" })}>Cancel</button>}
                            </>
                          )}
                          {["doctors", "services", "patients", "staff", "availability"].includes(resource) && id && (
                            <button type="button" onClick={() => remove(id)}>Delete</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : dashboard ? (
          <pre className="admin-json">{JSON.stringify(dashboard, null, 2)}</pre>
        ) : (
          <p className="muted">No data.</p>
        )}
      </section>
    </main>
  );
}
