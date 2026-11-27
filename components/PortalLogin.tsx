"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { portalFetch } from "./portal";

type Clinic = { id: string; name: string; slug: string };

export default function PortalLogin({ role }: { role: "doctor" | "patient" }) {
  const router = useRouter();
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [clinicId, setClinicId] = useState("");
  const [demoEmail, setDemoEmail] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [devCode, setDevCode] = useState("");
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    portalFetch<{ clinics: Clinic[]; demoDoctorEmail: string }>("/api/portal/meta")
      .then((data) => {
        setClinics(data.clinics);
        setClinicId(data.clinics[0]?.id || "");
        setDemoEmail(data.demoDoctorEmail);
      })
      .catch((cause: Error) => setError(cause.message));
  }, []);

  async function doctorLogin(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await portalFetch("/api/portal/doctor/login", {
        method: "POST",
        body: JSON.stringify({ clinicId, email, password }),
      });
      router.push("/doctor");
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  async function requestCode(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await portalFetch<{ challengeId: string; devCode?: string; warning?: string }>("/api/portal/patient/otp/request", {
        method: "POST",
        body: JSON.stringify({ clinicId, phone }),
      });
      setChallengeId(result.challengeId);
      setDevCode(result.devCode || "");
      setNotice(result.warning || "Verification code sent.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await portalFetch("/api/portal/patient/login", {
        method: "POST",
        body: JSON.stringify({ clinicId, challengeId, phone, code, name, consent }),
      });
      router.push("/patient");
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <main>
      <nav className="nav">
        <Link className="brand" href="/">
          <span className="brand-mark">MB</span>
          <span>MediBook<span className="brand-accent">AI</span></span>
        </Link>
        <div className="nav-links">
          <Link href="/">Booking demo</Link>
          <Link href={role === "doctor" ? "/patient/login" : "/doctor/login"}>
            {role === "doctor" ? "Patient login" : "Doctor login"}
          </Link>
        </div>
      </nav>
      <section className="portal-auth">
        <form className="booking-card portal-auth-card" onSubmit={role === "doctor" ? doctorLogin : challengeId ? verifyCode : requestCode}>
          <span className="eyebrow">{role === "doctor" ? "Doctor workspace" : "Patient portal"}</span>
          <h3>{role === "doctor" ? "Sign in to manage your timings" : "Sign in to book an appointment"}</h3>
          <p>{role === "doctor" ? "Set your working hours and see your bookings." : "Pick a problem, see doctors who are online and reserve a slot."}</p>
          <label>
            Clinic
            <select value={clinicId} onChange={(event) => setClinicId(event.target.value)}>
              {clinics.map((clinic) => (
                <option key={clinic.id} value={clinic.id}>{clinic.name}</option>
              ))}
            </select>
          </label>
          {role === "doctor" ? (
            <>
              <label>
                Email
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={demoEmail || "doctor@clinic.demo"} required />
              </label>
              <label>
                Password
                <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Demo@12345" required />
              </label>
              {demoEmail && <p className="portal-hint">Demo doctor: <code>{demoEmail}</code> · password <code>Demo@12345</code></p>}
            </>
          ) : (
            <>
              <label>
                Mobile number
                <input inputMode="numeric" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="9876543210" required={!challengeId} />
              </label>
              <label>
                Your name
                <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Full name" required={Boolean(challengeId)} />
              </label>
              {challengeId ? (
                <label>
                  6-digit code
                  <input inputMode="numeric" value={code} onChange={(event) => setCode(event.target.value)} maxLength={6} required />
                </label>
              ) : null}
              <label className="portal-consent">
                <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required />
                <span>I consent to MediBook storing my contact details to manage appointments, and I understand this is not an emergency service.</span>
              </label>
            </>
          )}
          <button className="primary portal-submit" type="submit" disabled={busy}>
            {busy ? "Please wait…" : role === "doctor" ? "Sign in" : challengeId ? "Verify and sign in" : "Send verification code"}
          </button>
          {devCode && <p className="portal-hint">Test mode code: <code>{devCode}</code></p>}
          {notice && <div className="notice success">{notice}</div>}
          {error && <div className="notice error">{error}</div>}
        </form>
      </section>
    </main>
  );
}
