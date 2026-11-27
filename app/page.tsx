import BookingWorkspace, { type ClinicOption } from "@/components/BookingWorkspace";
import { connectorHealth } from "@/lib/connectors";
import { listClinics } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function Home() {
  const clinics = listClinics().filter((clinic) => clinic.active);
  const options: ClinicOption[] = clinics.map((clinic) => {
    const health = connectorHealth(clinic);
    return {
      id: clinic.id,
      slug: clinic.slug,
      name: clinic.name,
      primaryColor: clinic.primaryColor,
      connector: health.label,
      mode: health.mode === "live" ? "live" : health.mode === "simulated" ? "simulated" : "local",
    };
  });

  return (
    <main>
      <nav className="nav">
        <a className="brand" href="#top">
          <span className="brand-mark">MB</span>
          <span>MediBook<span className="brand-accent">AI</span></span>
        </a>
        <div className="nav-links">
          <a href="#demo">Live demo</a>
          <a href="/patient">Patient portal</a>
          <a href="/doctor">Doctor portal</a>
          <a href="/widget?clinic=northstar">Widget</a>
          <a className="nav-admin" href="/admin">Clinic console</a>
        </div>
      </nav>

      <section className="hero" id="top">
        <div className="hero-copy">
          <span className="eyebrow">Multi-clinic appointment infrastructure</span>
          <h1>Every appointment, <span>handled in under a minute.</span></h1>
          <p>
            A multilingual booking agent that checks real availability, holds a slot, verifies the patient,
            takes payment and confirms only after server-side verification. Swap the clinic backend through
            one connector interface without changing the booking engine.
          </p>
          <div className="hero-actions">
            <a className="primary" href="#demo">Try the booking assistant</a>
            <a className="ghost" href="/patient/login">Patient sign in</a>
            <a className="ghost" href="/doctor/login">Doctor sign in</a>
          </div>
          <div className="hero-stats">
            <div><strong>{clinics.length}</strong><span>demo clinics</span></div>
            <div><strong>3</strong><span>languages</span></div>
            <div><strong>&lt;60s</strong><span>average booking</span></div>
          </div>
        </div>
        <div className="hero-panel" aria-hidden="true">
          <div className="panel-top"><span className="panel-dot" /> booking-engine.log</div>
          <div className="panel-line"><span className="orange">tenant</span> northstar-clinic / mock</div>
          <div className="panel-line"><span className="orange">tenant</span> lakeside-health / rest</div>
          <div className="panel-line"><span className="orange">tenant</span> horizon-fhir / fhir</div>
          <div className="panel-line">patient: &quot;need a skin check this week&quot;</div>
          <div className="panel-line"><span className="orange">slots</span> real availability → hold 10 min</div>
          <div className="panel-line"><span className="orange">otp</span> verified → payment → confirmed</div>
          <div className="panel-bar"><span /></div>
          <div className="panel-line muted">no direct AI database access · audit logged</div>
        </div>
      </section>

      <section className="section" id="connectors">
        <div className="section-head">
          <div>
            <span className="eyebrow">Connector architecture</span>
            <h2>One engine. Any clinic system.</h2>
          </div>
          <p>Each tenant selects a connector. The AI only calls allow-listed tools through the integration layer.</p>
        </div>
        <div className="agent-grid">
          {clinics.map((clinic, index) => {
            const option = options[index];
            return (
              <article className="agent-card" key={clinic.id}>
                <div className="agent-card-top">
                  <span className="agent-avatar large" style={{ background: clinic.primaryColor }}>{clinic.slug.slice(0, 2).toUpperCase()}</span>
                  <span className={`key-pill ${option.mode === "live" ? "live" : "demo"}`}>{option.mode}</span>
                </div>
                <h3>{clinic.name}</h3>
                <span className="specialty">{option.connector}</span>
                <p>{clinic.address}. Slot source: {clinic.connectorId === "mock" ? "local SQLite engine" : clinic.connectorId === "rest" ? "REST clinic API" : "FHIR R4 resources"}.</p>
                <div className="tags">
                  <span>{clinic.currency.toUpperCase()}</span>
                  <span>{clinic.languages.length} languages</span>
                  <span>{clinic.paymentMode} payments</span>
                </div>
                <div className="agent-card-foot">
                  <span>{clinic.slug}</span>
                  <span>emergency: {clinic.emergencyNumber}</span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="section dark" id="demo">
        <div id="booking" />
        <BookingWorkspace clinics={options} initialClinicId={options[0]?.id} />
      </section>

      <section className="section" id="safety">
        <div className="section-head">
          <div>
            <span className="eyebrow">Safety and payments</span>
            <h2>No false confirmations.</h2>
          </div>
          <p>Emergency language stops the flow before the model runs. A booking is never marked confirmed until payment is verified.</p>
        </div>
        <div className="feature-grid">
          <article className="feature-card accent">
            <span className="feature-number">01</span>
            <h3>Deterministic safety gate</h3>
            <p>Emergency phrases in English, Kannada and Hindi return an immediate call-emergency card and block booking.</p>
          </article>
          <article className="feature-card">
            <span className="feature-number">02</span>
            <h3>Phone OTP</h3>
            <p>Codes are HMAC-hashed, expire quickly, limit attempts and issue a short-lived verification token.</p>
          </article>
          <article className="feature-card accent">
            <span className="feature-number">03</span>
            <h3>Stripe + labelled demo</h3>
            <p>Test-mode checkout and signed webhooks confirm payment. Demo outcomes simulate success, failure, pending, timeout and duplicate.</p>
          </article>
          <article className="feature-card">
            <span className="feature-number">04</span>
            <h3>Audit trail</h3>
            <p>Every tool call, hold, payment, refund and notification is written to the tenant-scoped audit log.</p>
          </article>
        </div>
      </section>

      <footer className="footer">
        <div className="brand">
          <span className="brand-mark">MB</span>
          <span>MediBook<span className="brand-accent">AI</span></span>
        </div>
        <p>AI-assisted intake and booking only. Not a diagnostic system and not for emergencies.</p>
        <a href="/api/health">System status →</a>
      </footer>
    </main>
  );
}
