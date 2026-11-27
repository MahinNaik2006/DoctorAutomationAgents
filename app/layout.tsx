import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MediBook AI | Multi-clinic appointment infrastructure",
  description: "Connector-based AI appointment booking with real availability, OTP verification, payments and multilingual support.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
