import type { ShipmentDTO } from "@fiber-freight/shared";

export const STATUS_BADGE_CLASSES: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "bg-slate-100 text-slate-600",
  DELIVERED: "bg-teal-50 text-teal-700",
  DISPUTED: "bg-rose-50 text-rose-700",
  AWAITING_PAYMENT: "bg-sky-50 text-sky-700",
  PAYMENT_UNCERTAIN: "bg-amber-50 text-amber-700",
  PAYMENT_FAILED: "bg-rose-50 text-rose-700",
  PAID: "bg-emerald-50 text-emerald-700",
};

export const STATUS_DOT_CLASSES: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "bg-slate-300",
  DELIVERED: "bg-teal-500",
  DISPUTED: "bg-rose-500",
  AWAITING_PAYMENT: "bg-sky-500",
  PAYMENT_UNCERTAIN: "bg-amber-500",
  PAYMENT_FAILED: "bg-rose-500",
  PAID: "bg-emerald-500",
};

export const STATUS_LABELS: Record<ShipmentDTO["status"], string> = {
  REGISTERED: "Needs CMR",
  DELIVERED: "Needs invoice",
  DISPUTED: "Disputed",
  AWAITING_PAYMENT: "Awaiting payment",
  PAYMENT_UNCERTAIN: "Reconcile",
  PAYMENT_FAILED: "Failed",
  PAID: "Paid",
};

export const INPUT_CLASS =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 transition-[border-color,box-shadow] duration-150 focus:border-teal-700 focus:outline-none focus:ring-3 focus:ring-teal-700/12 disabled:bg-slate-50 disabled:text-slate-500";

export const LABEL_CLASS = "text-[13px] font-medium text-slate-700";

export const BTN_PRIMARY =
  "btn-press inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-teal-700 bg-teal-700 px-4 py-2 text-[13px] font-medium text-white no-underline hover:bg-teal-800 hover:border-teal-800 disabled:cursor-not-allowed disabled:opacity-45";

export const BTN_SECONDARY =
  "btn-press inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 no-underline hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-45";

export const BTN_GHOST =
  "btn-press inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1.5 text-[13px] font-medium text-slate-500 no-underline hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-45";

export const BTN_DANGER =
  "btn-press inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-[13px] font-medium text-rose-700 no-underline hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45";

export const CARD_CLASS =
  "rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]";
