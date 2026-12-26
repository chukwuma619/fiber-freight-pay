import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fiber Freight Pay — Prototype v1 (Testnet & Simulated)",
  description:
    "Automated transport order matching, delivery-triggered payouts, and accountant-ready records on Nervos CKB Fiber Network.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
