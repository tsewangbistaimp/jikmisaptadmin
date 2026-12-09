import * as React from "react";
import { toast } from "sonner";
import { MessageCircle, Share2, Copy } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea, Label } from "@/components/ui/input";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { BookingWithRelations } from "@/lib/database.types";

const HOTEL_NAME = "Jikmis Apartment";
const HOTEL_PHONE = "+977 9708538395";

/** A reminder only makes sense when something is owed on a live booking. */
export function canSendReminder(b: BookingWithRelations) {
  const status = b.booking_status as string;
  return Number(b.remaining_balance) > 0 && !["cancelled", "rejected", "expired"].includes(status);
}

/** Formal, polite payment-reminder message addressed to the guest by name. */
export function buildReminderMessage(b: BookingWithRelations) {
  const name = b.guest?.full_name?.trim() || "Guest";
  const room = b.room?.room_number ? `Room ${b.room.room_number}` : "your room";
  return [
    `Dear ${name},`,
    "",
    `Greetings from ${HOTEL_NAME}.`,
    "",
    `We hope you are enjoying your stay. This is a kind reminder regarding your booking ${b.booking_number} (${room}, ${formatDate(b.check_in)} to ${formatDate(b.check_out)}).`,
    "",
    `As per our records, an outstanding balance of ${formatCurrency(Number(b.remaining_balance))} remains on your booking.`,
    "",
    "We kindly request you to complete your due payment at your earliest convenience. If you have already made this payment, please disregard this message and accept our thanks.",
    "",
    "Should you need any assistance with the payment, please feel free to contact us.",
    "",
    "Thank you for choosing " + HOTEL_NAME + ".",
    "",
    "Warm regards,",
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
  const [message, setMessage] = React.useState("");

  React.useEffect(() => {
    if (booking) setMessage(buildReminderMessage(booking));
  }, [booking]);

  if (!booking) return null;

  const wa = whatsappNumber(booking.guest?.phone);
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const sendWhatsApp = () => {
    const base = wa ? `https://wa.me/${wa}` : "https://wa.me/";
    window.open(`${base}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  };

  const nativeShare = async () => {
    try {
      await navigator.share({ title: `Payment reminder — ${booking.booking_number}`, text: message });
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
    <Dialog open={!!booking} onClose={onClose} title="Share payment reminder" description={`${booking.guest?.full_name ?? "Guest"} · due ${formatCurrency(Number(booking.remaining_balance))}`} className="max-w-md">
      <div className="space-y-4">
        <div>
          <Label>Message (you can edit it before sending)</Label>
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={12} className="text-sm" />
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
