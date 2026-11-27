"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { BookingSummary } from "@/lib/types";

interface Props {
  appointmentId: string;
  clinicId: string;
  token: string;
}

const OUTCOMES = ["success", "failure", "pending", "timeout", "duplicate"] as const;

export default function DemoPayment({ appointmentId, clinicId, token }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<BookingSummary | null>(null);

  async function simulate(outcome: (typeof OUTCOMES)[number]) {
    setBusy(outcome);
    setError("");
    try {
      const response = await fetch(`/api/payments/demo?clinicId=${encodeURIComponent(clinicId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointmentId, token, outcome }),
      });
      const data = (await response.json()) as { summary?: BookingSummary; error?: string };
      if (!response.ok) throw new Error(data.error || "Payment simulation failed.");
      setSummary(data.summary || null);
      if (outcome === "success" || outcome === "duplicate") {
        router.push(`/payment/success?appointmentId=${appointmentId}&clinicId=${clinicId}`);
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <main className="payment-page">
      <div className="payment-card">
        <span className="eyebrow">Labelled sandbox payment</span>
        <h1>Confirm your appointment</h1>
        <p>No real charge is made. Choose the outcome you want to test.</p>
        {summary && (
          <div className="summary-card payment-summary">
            <strong>{summary.doctorName} · {summary.serviceName}</strong>
            <div><span>Status</span><b>{summary.status}</b></div>
            <div><span>Payment</span><b>{summary.paymentStatus}</b></div>
          </div>
        )}
        {error && <div className="notice error">{error}</div>}
        <div className="payment-outcomes">
          {OUTCOMES.map((outcome) => (
            <button key={outcome} className="primary full" type="button" onClick={() => simulate(outcome)} disabled={Boolean(busy)}>
              {busy === outcome ? "Processing…" : outcome}
            </button>
          ))}
        </div>
        <p className="fine-print">Payment token is bound to this appointment and expires in 20 minutes.</p>
      </div>
    </main>
  );
}
