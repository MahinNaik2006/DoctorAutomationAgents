import Link from "next/link";
import { getAppointment } from "@/lib/db";
import { bookingSummary } from "@/lib/integration-layer";
import { dateLabel, timeLabel } from "@/lib/slots";
import { resolveOptionalClinic } from "@/lib/tenant";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ appointmentId?: string; clinicId?: string; session_id?: string }>;
}

export default async function PaymentSuccessPage({ searchParams }: Props) {
  const params = await searchParams;
  const clinic = resolveOptionalClinic(new Request(`http://localhost/payment/success?clinicId=${encodeURIComponent(params.clinicId || "")}`));
  const appointment = params.appointmentId && clinic ? getAppointment(clinic.id, params.appointmentId) : undefined;
  const paid = appointment?.paymentStatus === "paid";

  return (
    <main className="payment-page">
      <div className="payment-card">
        <span className="eyebrow">Payment status</span>
        <h1>{paid ? "You're all set." : "We're verifying your payment."}</h1>
        {appointment && clinic ? (
          <>
            <p>
              {dateLabel(appointment.date, appointment.language)} at {timeLabel(appointment.time, appointment.language)} with{" "}
              {bookingSummary(clinic, appointment).doctorName}.
            </p>
            <p className="muted">
              Payment: {appointment.paymentStatus} · Appointment: {appointment.status}. Signed webhooks confirm paid sessions automatically.
            </p>
          </>
        ) : (
          <p>We could not find that appointment for this clinic.</p>
        )}
        <Link className="primary full" href={clinic ? `/widget?clinic=${clinic.slug}` : "/"}>Back to booking</Link>
      </div>
    </main>
  );
}
