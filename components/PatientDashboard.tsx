"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  portalFetch,
  type PortalAppointment,
  type PortalCategory,
  type PortalDoctor,
  type PortalSession,
} from "./portal";

type WaitlistEntry = { id: string; doctor_name: string; category_label: string | null; date_from: string; date_to: string; status: string };

function tomorrow(): string {
  const date = new Date(Date.now() + 86_400_000);
  return date.toISOString().slice(0, 10);
}

export default function PatientDashboard() {
  const router = useRouter();
  const [session, setSession] = useState<PortalSession | null>(null);
  const [categories, setCategories] = useState<PortalCategory[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState(tomorrow());
  const [onlineOnly, setOnlineOnly] = useState(true);
  const [doctors, setDoctors] = useState<PortalDoctor[]>([]);
  const [bookings, setBookings] = useState<PortalAppointment[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [selected, setSelected] = useState<{ doctorId: string; serviceId: string; time: string } | null>(null);
  const [note, setNote] = useState("");
  const [waitDoctor, setWaitDoctor] = useState("");
  const [waitFrom, setWaitFrom] = useState(tomorrow());
  const [waitTo, setWaitTo] = useState(tomorrow());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const initialized = useRef(false);

  const loadDoctors = useCallback(async (category = categoryId, selectedDate = date, onlyOnline = onlineOnly) => {
    const query = new URLSearchParams({ date: selectedDate, loggedInOnly: String(onlyOnline) });
    if (category) query.set("categoryId", category);
    const data = await portalFetch<{ doctors: PortalDoctor[] }>(`/api/portal/doctors?${query}`);
    setDoctors(data.doctors);
    setWaitDoctor((current) => current || data.doctors[0]?.id || "");
  }, [categoryId, date, onlineOnly]);

  const loadBookings = useCallback(async () => {
    const [bookingData, waitData] = await Promise.all([
      portalFetch<{ appointments: PortalAppointment[] }>("/api/portal/bookings"),
      portalFetch<{ entries: WaitlistEntry[] }>("/api/portal/waitlist"),
    ]);
    setBookings(bookingData.appointments);
    setWaitlist(waitData.entries);
  }, []);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    (async () => {
      const data = await portalFetch<PortalSession>("/api/portal/session");
      if (data.type !== "patient") {
        router.replace("/patient/login");
        return;
      }
      setSession(data);
      const meta = await portalFetch<{ categories: PortalCategory[] }>("/api/portal/meta");
      const firstCategory = meta.categories[0]?.id || "";
      setCategories(meta.categories);
      setCategoryId(firstCategory);
      await loadDoctors(firstCategory, date, onlineOnly);
      await loadBookings();
    })().catch(() => router.replace("/patient/login"));
  }, [router, loadDoctors, loadBookings, date, onlineOnly]);

  async function reserveSlot() {
    if (!selected) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await portalFetch<{ appointment: PortalAppointment }>("/api/portal/bookings", {
        method: "POST",
        body: JSON.stringify({
          doctorId: selected.doctorId,
          serviceId: selected.serviceId,
          date,
          time: selected.time,
          categoryId,
          note,
        }),
      });
      setNotice(`Slot held for ${result.appointment.date} at ${result.appointment.time}. Confirm it below to complete your booking.`);
      setSelected(null);
      setNote("");
      await Promise.all([loadDoctors(), loadBookings()]);
    } catch (cause) {
      setError((cause as Error).message);
      await loadDoctors();
    } finally {
      setBusy(false);
    }
  }

  async function bookingAction(id: string, action: "confirm" | "cancel") {
    setBusy(true);
    setError("");
    try {
      await portalFetch(`/api/portal/bookings/${encodeURIComponent(id)}/${action}`, { method: "POST", body: JSON.stringify({}) });
      setNotice(action === "confirm" ? "Appointment confirmed. Demo payment recorded." : "Appointment cancelled.");
      await Promise.all([loadDoctors(), loadBookings()]);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function joinWaitlist(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await portalFetch("/api/portal/waitlist", {
        method: "POST",
        body: JSON.stringify({ doctorId: waitDoctor, categoryId, dateFrom: waitFrom, dateTo: waitTo || waitFrom }),
      });
      setNotice("You are on the waitlist. We will offer you a slot if one opens.");
      await loadBookings();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await portalFetch("/api/portal/logout", { method: "POST", body: JSON.stringify({}) });
    router.replace("/patient/login");
  }

  const selectedDoctor = doctors.find((doctor) => doctor.id === selected?.doctorId);
  const activeCategory = categories.find((item) => item.id === categoryId);

  return (
    <main>
      <nav className="nav">
        <Link className="brand" href="/">
          <span className="brand-mark">MB</span>
          <span>MediBook<span className="brand-accent">AI</span></span>
        </Link>
        <div className="nav-links">
          <Link href="/">Booking demo</Link>
          <Link href="/doctor">Doctor workspace</Link>
          <button className="nav-link-button" onClick={logout}>Sign out</button>
        </div>
      </nav>
      <section className="portal-head">
        <span className="eyebrow">Patient portal</span>
        <h1>{session ? `Hello, ${session.user.name}` : "Loading doctors…"}</h1>
        <p>Choose what is bothering you, find a doctor who is online, then reserve one of their live slots.</p>
      </section>
      <section className="portal-grid">
        <div className="portal-card booking-card portal-wide">
          <h3>1. What is the problem?</h3>
          <p>Results and doctor suggestions change with the reason you choose.</p>
          <div className="category-grid">
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                className={`category-chip ${categoryId === category.id ? "selected" : ""}`}
                onClick={() => { setCategoryId(category.id); setSelected(null); void loadDoctors(category.id); }}
              >
                <strong>{category.label}</strong>
                <small>{category.description}</small>
                {category.urgency === "urgent" && <span className="urgent-pill">priority</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="portal-card booking-card">
          <h3>2. Pick a date</h3>
          <label>Appointment date<input type="date" value={date} min={new Date().toISOString().slice(0, 10)} onChange={(event) => { const value = event.target.value; setDate(value); setSelected(null); void loadDoctors(categoryId, value); }} required /></label>
          <label className="portal-consent">
            <input type="checkbox" checked={onlineOnly} onChange={(event) => { const value = event.target.checked; setOnlineOnly(value); void loadDoctors(categoryId, date, value); }} />
            <span>Show only doctors who are logged in right now</span>
          </label>
          <form onSubmit={joinWaitlist} className="portal-waitlist">
            <h3>Join a waitlist</h3>
            <label>Doctor
              <select value={waitDoctor} onChange={(event) => setWaitDoctor(event.target.value)} required>
                {doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
              </select>
            </label>
            <div className="form-row">
              <label>From<input type="date" value={waitFrom} onChange={(event) => setWaitFrom(event.target.value)} required /></label>
              <label>To<input type="date" value={waitTo} onChange={(event) => setWaitTo(event.target.value)} /></label>
            </div>
            <button className="ghost portal-submit" type="submit" disabled={busy}>Join waitlist</button>
          </form>
        </div>

        <div className="portal-card booking-card">
          <h3>3. Reserve a slot</h3>
          {selectedDoctor ? (
            <>
              <p><strong>{selectedDoctor.name}</strong> · {selectedDoctor.specialty} · {selected?.time}</p>
              <label>Note for the doctor
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder={activeCategory ? `e.g. ${activeCategory.description}` : "Briefly describe your symptoms"} />
              </label>
              <button className="primary portal-submit" onClick={reserveSlot} disabled={busy}>{busy ? "Holding slot…" : "Reserve this slot"}</button>
            </>
          ) : (
            <p className="muted">Choose a time from a doctor card to continue.</p>
          )}
        </div>

        <div className="portal-card booking-card portal-wide">
          <h3>Doctors available for {activeCategory?.label || "all problems"}</h3>
          <p>{doctors.length} doctor{doctors.length === 1 ? "" : "s"} · {doctors.filter((doctor) => doctor.online).length} logged in</p>
          {doctors.length === 0 ? <p className="muted">No doctor has published slots for this problem and date. Try another day or switch off the online-only filter.</p> : (
            <div className="doctor-list">
              {doctors.map((doctor) => (
                <article className="doctor-card" key={doctor.id}>
                  <div className="doctor-top">
                    <div>
                      <h4>{doctor.name} <span className={`online-badge ${doctor.online ? "online" : ""}`}>{doctor.online ? "online" : "offline"}</span></h4>
                      <span className="specialty">{doctor.specialty} · {doctor.title || "Consultant"}</span>
                      <small>{doctor.startTime}–{doctor.endTime} · {doctor.slotMinutes} min slots{daysLabel(doctor.workingDays)}</small>
                    </div>
                    <div className="tags">{doctor.categories.map((label) => <span key={label}>{label}</span>)}</div>
                  </div>
                  <div className="slot-grid">
                    {(doctor.slots || []).map((time) => (
                      <button
                        key={time}
                        type="button"
                        className={`slot ${selected?.doctorId === doctor.id && selected.time === time ? "selected" : ""}`}
                        onClick={() => setSelected({ doctorId: doctor.id, serviceId: doctor.services[0]?.id || "", time })}
                      >
                        {time}
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>

        <div className="portal-card booking-card portal-wide">
          <h3>Your bookings and waitlist</h3>
          {bookings.length === 0 && waitlist.length === 0 ? <p className="muted">Nothing here yet. Reserve a slot above.</p> : (
            <table>
              <thead><tr><th>Item</th><th>Doctor / service</th><th>When</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {bookings.map((item) => (
                  <tr key={item.id}>
                    <td>{item.reason}<small>{item.id}</small></td>
                    <td>{item.doctor_name || "Doctor"}<small>{item.service_name || "Consultation"}</small></td>
                    <td>{item.date} · {item.time}</td>
                    <td><span className={`status ${item.status}`}>{item.status}</span></td>
                    <td className="portal-actions">
                      {item.status === "held" && <button className="link-button" disabled={busy} onClick={() => bookingAction(item.id, "confirm")}>Confirm</button>}
                      {!["cancelled", "completed"].includes(item.status) && <button className="link-button" disabled={busy} onClick={() => bookingAction(item.id, "cancel")}>Cancel</button>}
                    </td>
                  </tr>
                ))}
                {waitlist.map((item) => (
                  <tr key={item.id}>
                    <td>Waitlist · {item.category_label || "Consultation"}</td>
                    <td>{item.doctor_name}</td>
                    <td>{item.date_from} → {item.date_to}</td>
                    <td><span className={`status ${item.status}`}>{item.status}</span></td>
                    <td></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
      {notice && <div className="portal-notice notice success">{notice}</div>}
      {error && <div className="portal-notice notice error">{error}</div>}
    </main>
  );
}

function daysLabel(days: number[]): string {
  if (days.length === 0) return "no working days";
  return ` · ${days.map((day) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]).join(", ")}`;
}
