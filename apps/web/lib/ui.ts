import type { ShipmentDTO } from "@fiber-freight/shared";

export const STATUS_BADGE_CLASSES: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "bg-[#f8fafc] border-[#c1ccd6] text-[#16222c]",
  DELIVERED: "bg-[#e7f4f3] border-[#9ad1cf] text-[#085453]",
  DISPUTED: "bg-[#fdeeee] border-[#e9b1b3] text-[#a3262a]",
  PAYMENT_UNCERTAIN: "bg-[#fff5e3] border-[#efc982] text-[#9a5800]",
  PAYMENT_FAILED: "bg-[#fdeeee] border-[#e9b1b3] text-[#a3262a]",
  PAID: "bg-[#e8f5ee] border-[#a7d7be] text-[#146c43]",
};

export const INPUT_CLASS =
  "rounded-[6px] border border-[#c1ccd6] bg-white px-2.5 py-2 text-[13px] text-[#16222c] focus:border-[#0b6e6d] focus:outline-none focus:ring-2 focus:ring-[#0b6e6d]/20 disabled:bg-[#f8fafc] disabled:text-[#566775]";
