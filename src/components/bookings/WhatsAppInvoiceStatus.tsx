import * as React from "react";
import { toast } from "sonner";
import { MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/lib/supabase";
import { formatDateTime } from "@/lib/utils";
import { sendWhatsAppInvoice } from "@/lib/notifications/whatsappInvoice";
import type { BookingWithRelations, NotificationLog } from "@/lib/database.types";

type WhatsAppRow = Pick<
  NotificationLog,
  "id" | "template" | "status" | "delivery_status" | "failure_reason" | "invoice_path" | "sent_at" | "delivered_at" | "read_at" | "created_at"
>;

const STATUS_LABEL: Record<string, { label: string; tone: "slate" | "blue" | "green" | "red" | "amber" }> = {
  pending: { label: "Sending", tone: "amber" },
  sent: { label: "Sent", tone: "blue" },
  delivered: { label: "Delivered", tone: "green" },
  read: { label: "Read", tone: "green" },
  failed: { label: "Failed", tone: "red" },
};

/** Which label to show: Meta's delivery status wins once we have one. */
function statusOf(row: WhatsAppRow): string {
  if (row.status === "failed" || row.delivery_status === "failed") return "failed";
  return row.delivery_status ?? row.status;
}

/** "a1b2.../INV-JK-00012-01.pdf" -> "INV-JK-00012-01" */
function invoiceNumberOf(path: string | null): string | null {
  if (!path) return null;
  return path.split("/").pop()?.replace(/\.pdf$/, "") ?? null;
}

/**
 * The WhatsApp section of the booking details popup: last message status,
 * invoice number, the guest's consent switch and a Resend button.
 */
export function WhatsAppInvoiceStatus({ booking }: { booking: BookingWithRelations }) {
  const [row, setRow] = React.useState<WhatsAppRow | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [consent, setConsent] = React.useState<boolean>(booking.guest?.whatsapp_consent ?? false);
  const [savingConsent, setSavingConsent] = React.useState(false);
  const [sending, setSending] = React.useState(false);

  const load = React.useCallback(async () => {
    const { data, error } = await supabase
      .from("notification_log")
      .select("id, template, status, delivery_status, failure_reason, invoice_path, sent_at, delivered_at, read_at, created_at")
      .eq("booking_id", booking.id)
      .eq("channel", "whatsapp")
      .in("template", ["booking_confirmation", "payment_update"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) toast.error("Couldn't load WhatsApp status: " + error.message);
    setRow((data as WhatsAppRow | null) ?? null);
    setLoading(false);
  }, [booking.id]);

  React.useEffect(() => {
    setConsent(booking.guest?.whatsapp_consent ?? false);
    setLoading(true);
    void load();
  }, [booking, load]);

  const toggleConsent = async () => {
    if (!booking.guest?.id) return;
    const next = !consent;
    setSavingConsent(true);
    const { error } = await supabase.from("guests").update({ whatsapp_consent: next }).eq("id", booking.guest.id);
    setSavingConsent(false);
    if (error) {
      toast.error("Couldn't save WhatsApp consent: " + error.message);
      return;
    }
    setConsent(next);
    toast.success(next ? "Guest agreed to WhatsApp updates" : "WhatsApp updates turned off for this guest");
  };

  const resend = async () => {
    setSending(true);
    const result = await sendWhatsAppInvoice(booking.id, "resend");
    setSending(false);
    if (result.ok) toast.success(result.message);
    else toast.error(`WhatsApp not sent: ${result.message}`);
    void load();
  };

  const status = row ? statusOf(row) : null;
  const badge = status ? STATUS_LABEL[status] ?? { label: status, tone: "slate" as const } : null;
  const invoiceNo = row ? invoiceNumberOf(row.invoice_path) : null;
  const lastTime = row ? row.read_at ?? row.delivered_at ?? row.sent_at ?? row.created_at : null;

  return (
    <div>
      <p className="mb-2 flex items-center gap-1 text-[13px] font-semibold text-slate-400 dark:text-slate-500">
        <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
      </p>
      <div className="space-y-3 rounded-lg bg-slate-50 px-3 py-3 text-sm dark:bg-slate-800">
        {loading ? (
          <p className="text-slate-400 dark:text-slate-500">Loading…</p>
        ) : row && badge ? (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={badge.tone}>{badge.label}</Badge>
              <span className="text-slate-700 dark:text-slate-300">
                {row.template === "payment_update" ? "Payment update" : "Booking confirmation"}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {invoiceNo ? `Invoice ${invoiceNo}` : "No invoice"}
              {lastTime ? ` · ${formatDateTime(lastTime)}` : ""}
            </p>
            {status === "failed" && row.failure_reason && (
              <p className="text-xs text-red-600 dark:text-red-400">{row.failure_reason}</p>
            )}
          </div>
        ) : (
          <p className="text-slate-400 dark:text-slate-500">No WhatsApp message sent yet.</p>
        )}

        <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={consent}
            disabled={savingConsent || !booking.guest?.id}
            onChange={toggleConsent}
            className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-brand-600 dark:text-brand-400 focus:ring-brand-400"
          />
          Guest agrees to receive booking updates on WhatsApp
        </label>

        <Button size="sm" variant="outline" onClick={resend} loading={sending} disabled={sending || !consent}>
          <Send className="h-3.5 w-3.5" /> Resend WhatsApp invoice
        </Button>
        {!consent && (
          <p className="text-xs text-slate-400 dark:text-slate-500">Tick the consent box first to send on WhatsApp.</p>
        )}
      </div>
    </div>
  );
}
