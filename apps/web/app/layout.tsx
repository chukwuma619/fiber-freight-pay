import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fiber Freight — CKB Testnet",
  description:
    "Transport order matching, delivery-triggered payouts, and accountant-ready records on Nervos CKB Fiber Network testnet.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#f8fafc] text-[#0f172a] antialiased">
        {children}
      </body>
    </html>
  );
}
