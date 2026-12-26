import * as React from "react";
import { toast } from "sonner";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/input";
import { supabase } from "@/lib/supabase";
import { BOOKING_STATUS_LABELS } from "@/lib/constants";
import { bookingBalance } from "@/lib/money";
import { SAVE_TIMEOUT_MS, isUnconfirmed } from "@/lib/saving";
import { canCheckIn } from "@/lib/stays";
import { formatDate, formatExact, nightsText, todayISO } from "@/lib/utils";
import type { BookingWithRelations } from "@/lib/database.types";

/** Marks a confirmed guest as arrived. Only the status changes: no money, dates or room. */
export function CheckInDialog({
  booking,
  onClose,
  onDone,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => setError(null), [booking]);

  if (!booking) return null;

  const balance = bookingBalance(booking);
  const close = () => {
    if (!saving) onClose();
  };

  const finish = () => {
    toast.success(`${booking.guest?.full_name ?? "Guest"} checked in`);
    onDone();
    onClose();
  };

  const run = async () => {
    const today = todayISO();
    // The status and the dates are checked again at the moment of saving, and
    // .select() tells us if a row really changed.
    const saved = await supabase
      .from("bookings")
      .update({ booking_status: "checked_in" })
      .eq("id", booking.id)
      .eq("booking_status", "confirmed")
      .lte("check_in", today)
      .gt("check_out", today)
      .select("id")
      .abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
    if (!saved.error && saved.data.length > 0) return finish();
    if (saved.error && !isUnconfirmed(saved)) return setError(saved.error.message);

    // Nothing changed, or the answer never came: look at the booking itself.
    const { data: now, error: readError } = await supabase
      .from("bookings")
      .select("booking_status, check_in, check_out")
      .eq("id", booking.id)
      .abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS))
      .maybeSingle();
    if (now?.booking_status === "checked_in") return finish();
    onDone();
    if (saved.error || readError) return setError("We lost the connection before the check-in was confirmed. Try again.");
    if (!now) return setError("This booking no longer exists.");
    if (canCheckIn(now, today))
      return setError("The guest was not checked in. Your account may not be allowed to change this booking. Ask an admin to check the guest in.");
    if (now.booking_status === "confirmed") return setError("The dates of this booking do not include today, so the guest was not checked in.");
    const status = (BOOKING_STATUS_LABELS[now.booking_status] ?? now.booking_status).toLowerCase();
    setError(`This booking is now ${status}, so the guest was not checked in.`);
  };

  const confirmCheckIn = async () => {
    setSaving(true);
    setError(null);
    await run();
    setSaving(false);
  };

  return (
    <Dialog open={!!booking} onClose={close} title="Check in" description={booking.booking_number} className="max-w-sm">
      <div className="space-y-4">
        <div className="text-sm text-slate-600 dark:text-slate-400">
          <p className="font-medium text-slate-900 dark:text-slate-100">
            {booking.guest?.full_name} · Room {booking.room?.room_number}
          </p>
          <p>
            {formatDate(booking.check_in)} → {formatDate(booking.check_out)} · {nightsText(booking.nights)}
          </p>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">Has the guest arrived? You can't undo a check-in here.</p>
        {balance > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            Still to pay: {formatExact(balance)}. Checking in does not record a payment.
          </p>
        )}
        <FieldError message={error ?? undefined} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={close} disabled={saving}>
            Not yet
          </Button>
          <Button onClick={confirmCheckIn} loading={saving}>
            Yes, check in
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
