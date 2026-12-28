"use client";

import React from "react";
import { QRCodeSVG } from "qrcode.react";

interface InvoiceQrCodeProps {
  value: string;
  size?: number;
  title?: string;
}

export const InvoiceQrCode: React.FC<InvoiceQrCodeProps> = ({
  value,
  size = 220,
  title = "Fiber invoice QR code",
}) => {
  return (
    <div
      className="inline-flex rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
      role="img"
      aria-label={title}
    >
      <QRCodeSVG
        value={value}
        size={size}
        level="M"
        bgColor="#ffffff"
        fgColor="#000000"
        marginSize={2}
        title={title}
      />
    </div>
  );
};
