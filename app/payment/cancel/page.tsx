import Link from "next/link";

export default function PaymentCancelPage() {
  return (
    <main className="payment-page">
      <div className="payment-card">
        <span className="eyebrow">Payment cancelled</span>
        <h1>No charge was made.</h1>
        <p>Your slot is still held for now. Return to the booking page to try payment again.</p>
        <Link className="primary full" href="/#console">Return to booking</Link>
      </div>
    </main>
  );
}
