import * as React from "react";
import { toast } from "sonner";
import { MessageCircle, Share2, Copy, Wallet, LogIn, LogOut } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea, Label } from "@/components/ui/input";
import { formatCurrency, formatDate, cn } from "@/lib/utils";
import type { BookingWithRelations } from "@/lib/database.types";

const HOTEL_NAME = "Jikmis Apartment";
const HOTEL_PHONE = "+977 9708538395";

/** A reminder only makes sense when something is owed on a live booking. */
export function canSendReminder(b: BookingWithRelations) {
  const status = b.booking_status as string;
  return Number(b.remaining_balance) > 0 && !["cancelled", "rejected", "expired"].includes(status);
}

/** Check-in / check-out reminders are useful for any booking that is still live. */
export function canShareMessage(b: BookingWithRelations) {
  const status = b.booking_status as string;
  return !["cancelled", "rejected", "expired"].includes(status);
}

export type MessageKind = "payment" | "checkin" | "checkout";

/** Friendly check-in reminder. */
export function buildCheckInMessage(b: BookingWithRelations) {
  return [
    "Hello Sir,",
    `This is a friendly reminder that your check-in time is 2:00 PM on ${formatDate(b.check_in)}.`,
    `We look forward to welcoming you to ${HOTEL_NAME}!`,
    "Thank you,",
    `${HOTEL_NAME} Team`,
  ].join("\n");
}

/** Friendly check-out reminder. */
export function buildCheckOutMessage(b: BookingWithRelations) {
  return [
    "Hello Sir,",
    `This is a friendly reminder that your check-out time is 12:00 PM on ${formatDate(b.check_out)}.`,
    `We hope you enjoyed your stay at ${HOTEL_NAME}. Thank you for choosing us!`,
    "We look forward to welcoming you again.",
    "Best regards,",
    `${HOTEL_NAME} Team`,
  ].join("\n");
}

/** Short, simple payment-reminder message addressed to the guest by name. */
export function buildReminderMessage(b: BookingWithRelations) {
  const name = b.guest?.full_name?.trim() || "Guest";
  return [
    `Dear ${name},`,
    "",
    `This is a gentle reminder from ${HOTEL_NAME} about your booking ${b.booking_number}. Your due balance is ${formatCurrency(Number(b.remaining_balance))}.`,
    "",
    "Please complete the payment at your earliest convenience. If you have already paid, kindly ignore this message.",
    "",
    "Thank you,",
    HOTEL_NAME,
    HOTEL_PHONE,
  ].join("\n");
}

/** Turns a guest phone number into the digits-only international form that
 *  wa.me links need. Assumes Nepal (+977) when no country code is present. */
function whatsappNumber(raw: string | null | undefined) {
  if (!raw) return null;
  let d = raw.replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("977")) return d;
  if (d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) return "977" + d;
  return d.length >= 11 ? d : null; // already has some other country code
}

export function PaymentReminderDialog({ booking, onClose }: { booking: BookingWithRelations | null; onClose: () => void }) {
  const [kind, setKind] = React.useState<MessageKind>("payment");
  const [message, setMessage] = React.useState("");

  const messageFor = (b: BookingWithRelations, k: MessageKind) =>
    k === "payment" ? buildReminderMessage(b) : k === "checkin" ? buildCheckInMessage(b) : buildCheckOutMessage(b);

  // When a booking is opened, pick the most useful card first: payment if
  // money is due, otherwise check-out for a guest who is in, else check-in.
  React.useEffect(() => {
    if (!booking) return;
    const first: MessageKind = canSendReminder(booking) ? "payment" : booking.booking_status === "checked_in" ? "checkout" : "checkin";
    setKind(first);
    setMessage(messageFor(booking, first));
  }, [booking]);

  const pick = (k: MessageKind) => {
    if (!booking) return;
    setKind(k);
    setMessage(messageFor(booking, k));
  };

  if (!booking) return null;

  const wa = whatsappNumber(booking.guest?.phone);
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const sendWhatsApp = () => {
    const base = wa ? `https://wa.me/${wa}` : "https://wa.me/";
    window.open(`${base}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  };

  const nativeShare = async () => {
    try {
      await navigator.share({ title: `Message — ${booking.booking_number}`, text: message });
    } catch {
      /* user closed the share sheet */
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast.success("Message copied");
    } catch {
      toast.error("Couldn't copy — select the text and copy it manually");
    }
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title="Share message with guest" description={`${booking.guest?.full_name ?? "Guest"} · ${booking.booking_number}`} className="max-w-md">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {([
            { k: "payment" as const, label: "Payment due", sub: canSendReminder(booking) ? formatCurrency(Number(booking.remaining_balance)) : "Nothing due", icon: Wallet, off: !canSendReminder(booking) },
            { k: "checkin" as const, label: "Check-in", sub: formatDate(booking.check_in), icon: LogIn, off: false },
            { k: "checkout" as const, label: "Check-out", sub: formatDate(booking.check_out), icon: LogOut, off: false },
          ]).map(({ k, label, sub, icon: Icon, off }) => (
            <button
              key={k}
              type="button"
              disabled={off}
              onClick={() => pick(k)}
              className={cn(
                "flex flex-col items-center gap-1 rounded-2xl border px-2 py-3 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                kind === k
                  ? "border-brand-400 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-500/10 dark:text-brand-300"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              )}
            >
              <Icon className="h-5 w-5" />
              <span className="text-xs font-semibold">{label}</span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">{sub}</span>
            </button>
          ))}
        </div>
        <div>
          <Label>Message (you can edit it before sending)</Label>
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={9} className="text-sm" />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button onClick={sendWhatsApp} className="flex-1">
            <MessageCircle className="h-4 w-4" /> {wa ? "Send on WhatsApp" : "Open WhatsApp"}
          </Button>
          {canNativeShare && (
            <Button variant="outline" onClick={nativeShare} className="flex-1">
              <Share2 className="h-4 w-4" /> Share…
            </Button>
          )}
          <Button variant="outline" onClick={copy} className="flex-1">
            <Copy className="h-4 w-4" /> Copy
          </Button>
        </div>
        {!wa && <p className="text-xs text-slate-500">This guest has no valid phone number saved, so WhatsApp will ask you to pick the contact.</p>}
      </div>
    </Dialog>
  );
}
