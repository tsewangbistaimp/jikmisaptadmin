import * as React from "react";
import { toast } from "sonner";
import { Share2, Printer, Building2, Wallet, ShieldCheck, IdCard, ImagePlus, Loader2, Plus, Trash2, Undo2, CheckCircle2, User, DoorClosed, Download, Ban, LogIn } from "lucide-react";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, Select, Textarea, FieldError } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency, formatDate, formatDateTime, formatExact, todayISO, cn } from "@/lib/utils";
import { canCheckIn } from "@/lib/stays";
import { BOOKING_SOURCE_LABELS, BOOKING_STATUS_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { LIVE_STATUSES, amountToCollect, bookingBalance, isCalledOff, isLive, paymentBadge, readAmount, toPaisa } from "@/lib/money";
import { invoiceContent } from "@/lib/invoice";
import { MAYBE_SAVED_MESSAGE, SAVE_TIMEOUT_MS, isUnconfirmed } from "@/lib/saving";
import { StayPriceChange } from "@/components/bookings/StayPriceChange";
import { bookingStatusTone } from "@/lib/badge-tones";
import { PaymentReminderDialog, canShareMessage } from "@/components/bookings/PaymentReminderDialog";
import { WhatsAppInvoiceStatus } from "@/components/bookings/WhatsAppInvoiceStatus";
import { notifyPaymentOnWhatsApp } from "@/lib/notifications/whatsappInvoice";
import type { BookingService, BookingWithRelations, PaymentMethod, Service, Transaction } from "@/lib/database.types";

type TransactionWithStaff = Transaction & { staff: { full_name: string } | null };

// ---------------------------------------------------------------------------
// View booking details + payment history
// ---------------------------------------------------------------------------
export function BookingDetailDialog({
  booking,
  onClose,
  onRecordPayment,
  onRecordRefund,
  onCheckIn,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onRecordPayment?: (booking: BookingWithRelations) => void;
  onRecordRefund?: (booking: BookingWithRelations) => void;
  onCheckIn?: (booking: BookingWithRelations) => void;
}) {
  const [transactions, setTransactions] = React.useState<TransactionWithStaff[]>([]);
  const [historyFailed, setHistoryFailed] = React.useState(false);
  const [addOns, setAddOns] = React.useState<BookingService[]>([]);
  const [idPhotoUrl, setIdPhotoUrl] = React.useState<string | null>(null);
  const [idPhotoUploading, setIdPhotoUploading] = React.useState(false);
  const idFileInputRef = React.useRef<HTMLInputElement>(null);
  const [reminding, setReminding] = React.useState(false);

  const loadIdPhoto = React.useCallback((path: string | null | undefined) => {
    if (!path) {
      setIdPhotoUrl(null);
      return;
    }
    supabase.storage
      .from("guest-documents")
      .createSignedUrl(path, 3600)
      .then(({ data }) => setIdPhotoUrl(data?.signedUrl ?? null));
  }, []);

  const handleIdPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !booking?.guest?.id) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose an image file");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Image must be smaller than 8MB");
      return;
    }
    setIdPhotoUploading(true);
    const ext = file.name.split(".").pop() || "jpg";
    const path = `${Date.now()}-${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from("guest-documents").upload(path, file);
    if (uploadError) {
      setIdPhotoUploading(false);
      toast.error(uploadError.message);
      return;
    }
    const { error: updateError } = await supabase
      .from("guests")
      .update({ id_document_path: path })
      .eq("id", booking.guest.id);
    setIdPhotoUploading(false);
    if (updateError) {
      toast.error(updateError.message);
      return;
    }
    toast.success("Guest ID photo updated");
    loadIdPhoto(path);
  };

  const reloadTransactions = React.useCallback(() => {
    if (!booking) return;
    supabase
      .from("transactions")
      .select("*, staff:profiles(full_name)")
      .eq("booking_id", booking.id)
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        // Never say "no payments" when we do not know: staff check this list
        // to see if a payment was saved.
        setHistoryFailed(!!error);
        setTransactions((data as TransactionWithStaff[]) ?? []);
      });
  }, [booking]);

  React.useEffect(() => {
    if (!booking) return;
    reloadTransactions();
    supabase
      .from("booking_services")
      .select("*")
      .eq("booking_id", booking.id)
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load add-ons: " + error.message);
        setAddOns((data as BookingService[]) ?? []);
      });

    loadIdPhoto(booking.guest?.id_document_path);
  }, [booking, reloadTransactions, loadIdPhoto]);

  if (!booking) return null;

  return (
    <>
    <Dialog open={!!booking} onClose={onClose} title={booking.booking_number} description="Booking details" className="max-w-lg">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={bookingStatusTone(booking.booking_status)} className="capitalize">
            {booking.booking_status.replace("_", " ")}
          </Badge>
          <Badge tone={paymentBadge(booking).tone}>{paymentBadge(booking).label}</Badge>
          {canShareMessage(booking) && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => setReminding(true)}>
              <Share2 className="h-3.5 w-3.5" /> Share message
            </Button>
          )}
        </div>

        {onCheckIn && canCheckIn(booking, todayISO()) && (
          <Button className="w-full" onClick={() => onCheckIn(booking)}>
            <LogIn className="h-4 w-4" /> Check in
          </Button>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm">
          <Info label="Guest" value={booking.guest?.full_name} />
          <Info label="Phone" value={booking.guest?.phone ?? "—"} />
          <Info label="Room" value={`${booking.room?.room_number} · ${booking.room?.room_type}`} />
          <Info label="Guests" value={String(booking.guest_count)} />
          <Info label="Check-in" value={formatDate(booking.check_in)} />
          <Info label="Check-out" value={formatDate(booking.check_out)} />
          <Info label="Nights" value={String(booking.nights)} />
          <Info label="Source" value={BOOKING_SOURCE_LABELS[booking.booking_source]} />
          <Info label="Total" value={formatExact(booking.total_amount)} />
          <Info label={isCalledOff(booking) ? "Amount kept" : "Paid"} value={formatExact(booking.advance_paid)} />
          <Info label="Balance" value={formatExact(bookingBalance(booking))} />
          <Info label="Method" value={booking.payment_method ? PAYMENT_METHOD_LABELS[booking.payment_method] : "—"} />
          {booking.discount > 0 && <Info label="Discount" value={formatCurrency(booking.discount)} />}
          {booking.tax > 0 && <Info label="Tax" value={formatCurrency(booking.tax)} />}
        </div>

        <div>
          <p className="mb-2 flex items-center gap-1 text-[13px] font-semibold text-slate-400 dark:text-slate-500">
            <IdCard className="h-3.5 w-3.5" /> Guest ID
          </p>
          <input ref={idFileInputRef} type="file" accept="image/*" className="hidden" onChange={handleIdPhotoChange} />
          {idPhotoUrl ? (
            <div className="flex items-center gap-3">
              <a href={idPhotoUrl} target="_blank" rel="noreferrer">
                <img src={idPhotoUrl} alt="Guest ID" className="h-20 w-20 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-slate-700 hover:opacity-90" />
              </a>
              <button
                type="button"
                onClick={() => idFileInputRef.current?.click()}
                disabled={idPhotoUploading}
                className="text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 disabled:opacity-50"
              >
                {idPhotoUploading ? "Uploading…" : "Replace photo"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => idFileInputRef.current?.click()}
              disabled={idPhotoUploading}
              className="flex h-20 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-brand-200 bg-brand-50/40 text-brand-600 dark:text-brand-400 hover:border-brand-300 hover:bg-brand-50"
            >
              {idPhotoUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
              <span className="text-sm font-medium">
                {idPhotoUploading ? "Uploading…" : "Add guest ID photo"}
              </span>
            </button>
          )}
        </div>

        {booking.notes && (
          <div>
            <p className="text-[13px] font-semibold text-slate-400 dark:text-slate-500">Notes</p>
            <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{booking.notes}</p>
          </div>
        )}

        {addOns.length > 0 && (
          <div>
            <p className="mb-2 text-[13px] font-semibold text-slate-400 dark:text-slate-500">Services & Add-ons</p>
            <ul className="space-y-1.5">
              {addOns.map((a) => (
                <li key={a.id} className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm">
                  <span className="text-slate-700 dark:text-slate-300">
                    {a.name} {a.quantity > 1 ? `× ${a.quantity}` : ""}
                  </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">{formatCurrency(a.unit_price * a.quantity)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <WhatsAppInvoiceStatus booking={booking} />

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-semibold text-slate-400 dark:text-slate-500">Payment History</p>
            <div className="flex flex-wrap items-center gap-3">
              {onRecordRefund && booking.advance_paid > 0 && (
                <button
                  onClick={() => onRecordRefund(booking)}
                  className="flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:text-rose-700"
                >
                  <Undo2 className="h-3.5 w-3.5" /> Refund
                </button>
              )}
              {onRecordPayment && amountToCollect(booking) > 0 && (
                <button
                  onClick={() => onRecordPayment(booking)}
                  className="flex items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700"
                >
                  <Wallet className="h-3.5 w-3.5" /> Record Payment
                </button>
              )}
            </div>
          </div>
          {historyFailed ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
              <span>Couldn't load the payment history.</span>
              <Button size="sm" variant="outline" onClick={reloadTransactions}>
                Try again
              </Button>
            </div>
          ) : transactions.length === 0 ? (
            <p className="text-sm text-slate-400 dark:text-slate-500">No payments recorded yet.</p>
          ) : (
            <ul className="space-y-2">
              {transactions.map((t) => {
                const isRefund = t.transaction_type === "refund";
                return (
                  <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-800 dark:text-slate-200 capitalize">
                        {t.transaction_type} · {PAYMENT_METHOD_LABELS[t.payment_method]}
                      </p>
                      <p className="truncate text-xs text-slate-400 dark:text-slate-500">
                        {formatDateTime(t.created_at)}
                        {t.staff?.full_name ? ` · recorded by ${t.staff.full_name}` : ""}
                      </p>
                    </div>
                    <p className={`shrink-0 font-semibold ${isRefund ? "text-rose-600 dark:text-rose-400" : "text-slate-900 dark:text-slate-100"}`}>
                      {isRefund ? "−" : ""}
                      {formatExact(t.amount)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
    {reminding && <PaymentReminderDialog booking={booking} onClose={() => setReminding(false)} />}
    </>
  );
}

function Info({ label, value }: { label: string; value?: string }) {
  return (
    <div>
      <p className="text-xs text-slate-400 dark:text-slate-500">{label}</p>
      <p className="font-medium text-slate-800 dark:text-slate-200">{value ?? "—"}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Edit booking
// ---------------------------------------------------------------------------
export function EditBookingDialog({
  booking,
  onClose,
  onSaved,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [guestName, setGuestName] = React.useState("");
  const [checkIn, setCheckIn] = React.useState("");
  const [checkOut, setCheckOut] = React.useState("");
  const [totalAmount, setTotalAmount] = React.useState(0);
  // The total as it is in the database, to see if this form changes it.
  const [savedTotal, setSavedTotal] = React.useState(0);
  const [discount, setDiscount] = React.useState(0);
  const [tax, setTax] = React.useState(0);
  const [notes, setNotes] = React.useState("");
  const [bookingSource, setBookingSource] = React.useState("walk_in");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [addOns, setAddOns] = React.useState<BookingService[]>([]);
  const [services, setServices] = React.useState<Service[]>([]);
  const [addingItem, setAddingItem] = React.useState(false);
  const [itemMode, setItemMode] = React.useState<"catalog" | "custom">("catalog");
  const [selectedServiceId, setSelectedServiceId] = React.useState("");
  const [customName, setCustomName] = React.useState("");
  const [customPrice, setCustomPrice] = React.useState("");
  const [customQty, setCustomQty] = React.useState("1");
  const [itemBusy, setItemBusy] = React.useState(false);

  React.useEffect(() => {
    if (!booking) return;
    setGuestName(booking.guest?.full_name ?? "");
    setCheckIn(booking.check_in);
    setCheckOut(booking.check_out);
    setTotalAmount(booking.total_amount);
    setSavedTotal(booking.total_amount);
    setError(null);
    setDiscount(booking.discount ?? 0);
    setTax(booking.tax ?? 0);
    setNotes(booking.notes ?? "");
    setBookingSource(booking.booking_source);
    setAddingItem(false);

    supabase
      .from("booking_services")
      .select("*")
      .eq("booking_id", booking.id)
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load add-ons: " + error.message);
        setAddOns((data as BookingService[]) ?? []);
      });
    supabase
      .from("services")
      .select("*")
      .eq("status", "active")
      .order("name")
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load services: " + error.message);
        setServices((data as Service[]) ?? []);
      });
  }, [booking]);

  if (!booking) return null;

  const addItem = async () => {
    let name: string;
    let unitPrice: number;
    let quantity: number;
    let serviceId: string | null = null;

    if (itemMode === "catalog") {
      const svc = services.find((s) => s.id === selectedServiceId);
      if (!svc) {
        toast.error("Select a service to add");
        return;
      }
      name = svc.name;
      unitPrice = svc.price;
      quantity = 1;
      serviceId = svc.id;
    } else {
      const price = Number(customPrice);
      const qty = Math.max(1, Math.floor(Number(customQty)) || 1);
      if (!customName.trim()) {
        toast.error("Enter a name for the item");
        return;
      }
      if (!Number.isFinite(price) || price < 0) {
        toast.error("Enter a valid price");
        return;
      }
      name = customName.trim();
      unitPrice = price;
      quantity = qty;
    }

    // The server saves the item and updates the booking total in one step
    // (see add_booking_service_item in the migrations). For a catalog item
    // it uses the price list, so only the service id is sent.
    setItemBusy(true);
    const { data: result, error: rpcError } = await supabase.rpc("add_booking_service_item", {
      p_booking_id: booking.id,
      p_service_id: serviceId,
      p_name: serviceId ? null : name,
      p_unit_price: serviceId ? null : unitPrice,
      p_quantity: quantity,
    });
    setItemBusy(false);
    if (rpcError) {
      toast.error(rpcError.message);
      return;
    }
    const { item: inserted, total_amount: newTotal } = result as { item: BookingService; total_amount: number };

    setAddOns((prev) => [...prev, inserted as BookingService]);
    setTotalAmount(newTotal);
    setSavedTotal(newTotal);
    setSelectedServiceId("");
    setCustomName("");
    setCustomPrice("");
    setCustomQty("1");
    setAddingItem(false);
    toast.success("Item added");
    onSaved();
  };

  const removeItem = async (item: BookingService) => {
    // Quick check for a friendly message; the server checks this again.
    if (totalAmount - item.unit_price * item.quantity < booking.advance_paid) {
      toast.error("Can't remove — total would drop below the amount already paid");
      return;
    }
    setItemBusy(true);
    const { data: result, error: rpcError } = await supabase.rpc("remove_booking_service_item", { p_item_id: item.id });
    setItemBusy(false);
    if (rpcError) {
      toast.error(rpcError.message);
      return;
    }
    const newTotal = (result as { total_amount: number }).total_amount;
    setAddOns((prev) => prev.filter((a) => a.id !== item.id));
    setTotalAmount(newTotal);
    setSavedTotal(newTotal);
    toast.success("Item removed");
    onSaved();
  };

  const save = async () => {
    setError(null);
    const trimmedName = guestName.trim();
    if (booking.guest && trimmedName.length < 2) {
      setError("Guest name is required");
      return;
    }
    if (!checkIn || !checkOut || checkOut <= checkIn) {
      setError("Check-out must be after check-in");
      return;
    }
    if (toPaisa(totalAmount) < toPaisa(booking.advance_paid)) {
      setError(`The total can't be less than the ${formatExact(booking.advance_paid)} already paid. Record a refund first, or keep a higher total.`);
      return;
    }
    setSaving(true);

    // The name lives on the guest (guests.full_name), not on the booking,
    // so it is saved there. Only sent when it actually changed.
    if (booking.guest && trimmedName !== booking.guest.full_name) {
      const { error: guestError } = await supabase
        .from("guests")
        .update({ full_name: trimmedName })
        .eq("id", booking.guest.id);
      if (guestError) {
        setSaving(false);
        setError("Couldn't update the guest name: " + guestError.message);
        return;
      }
    }

    // The total is sent only when staff changed it here, and only if nobody
    // else changed it in the meantime.
    const totalChanged = toPaisa(totalAmount) !== toPaisa(savedTotal);
    let update = supabase
      .from("bookings")
      .update({
        check_in: checkIn,
        check_out: checkOut,
        ...(totalChanged && { total_amount: totalAmount }),
        discount: discount || 0,
        tax: tax || 0,
        notes: notes || null,
        booking_source: bookingSource,
      })
      .eq("id", booking.id);
    if (totalChanged) update = update.eq("total_amount", savedTotal);
    const { data: changed, error } = await update.select("id");
    setSaving(false);
    if (!error && changed.length === 0) {
      setError(
        "Nothing was changed. The booking may have been changed by someone else, or your account may not be allowed to edit it. Close this and open it again, or ask an admin."
      );
      onSaved();
      return;
    }
    if (error) {
      if (error.code === "23P01") setError("This room is already booked for the selected dates.");
      else setError(error.message);
      return;
    }
    toast.success("Booking updated");
    onSaved();
    onClose();
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title={`Edit ${booking.booking_number}`} className="max-w-md">
      <div className="space-y-4">
        {booking.guest && (
          <div>
            <Label>Guest name</Label>
            <Input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Full name" />
            <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">Changes the name on this guest's profile, so their other bookings show it too.</p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Check-in</Label>
            <Input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          </div>
          <div>
            <Label>Check-out</Label>
            <Input type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
          </div>
        </div>
        {(checkIn !== booking.check_in || checkOut !== booking.check_out) && (
          <StayPriceChange
            roomId={booking.room_id}
            checkIn={checkIn}
            checkOut={checkOut}
            oldTotal={savedTotal}
            paid={booking.advance_paid}
            extras={addOns.reduce((sum, a) => sum + a.unit_price * a.quantity, 0)}
            chosenTotal={totalAmount}
            onUseTotal={setTotalAmount}
          />
        )}
        <div>
          <Label>Total Amount</Label>
          <Input type="number" min={0} step="0.01" value={totalAmount} onChange={(e) => setTotalAmount(Number(e.target.value))} />
          <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">Updates automatically when you add or remove an item below. Changing the dates does not change it.</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Discount</Label>
            <Input type="number" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} />
          </div>
          <div>
            <Label>Tax</Label>
            <Input type="number" min={0} step="0.01" value={tax} onChange={(e) => setTax(Number(e.target.value))} />
          </div>
        </div>
        <p className="-mt-2 text-xs text-slate-400 dark:text-slate-500">Shown on the invoice as line items. Adjust Total Amount above to match if needed.</p>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label className="mb-0">Services & Add-ons</Label>
            {!addingItem && (
              <button
                type="button"
                onClick={() => setAddingItem(true)}
                className="flex items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add Item
              </button>
            )}
          </div>

          {addOns.length > 0 && (
            <ul className="mb-2 space-y-1.5">
              {addOns.map((a) => (
                <li key={a.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800">
                  <span className="text-slate-700 dark:text-slate-300">
                    {a.name} {a.quantity > 1 ? `× ${a.quantity}` : ""}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100">{formatCurrency(a.unit_price * a.quantity)}</span>
                    <button
                      type="button"
                      onClick={() => removeItem(a)}
                      disabled={itemBusy}
                      aria-label={`Remove ${a.name}`}
                      className="text-slate-400 dark:text-slate-500 hover:text-red-500 dark:hover:text-red-400 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {addingItem && (
            <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setItemMode("catalog")}
                  className={`rounded-full px-3.5 py-2 text-xs font-medium ${itemMode === "catalog" ? "bg-brand-500 text-white" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}
                >
                  From catalog
                </button>
                <button
                  type="button"
                  onClick={() => setItemMode("custom")}
                  className={`rounded-full px-3.5 py-2 text-xs font-medium ${itemMode === "custom" ? "bg-brand-500 text-white" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}
                >
                  Custom item
                </button>
              </div>

              {itemMode === "catalog" ? (
                <Select value={selectedServiceId} onChange={(e) => setSelectedServiceId(e.target.value)}>
                  <option value="">Select a service…</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {formatCurrency(s.price)}
                    </option>
                  ))}
                </Select>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    className="col-span-3"
                    placeholder="Item name"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                  />
                  <Input type="number" min={0} placeholder="Price" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} />
                  <Input type="number" min={1} placeholder="Qty" value={customQty} onChange={(e) => setCustomQty(e.target.value)} />
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setAddingItem(false)}>
                  Cancel
                </Button>
                <Button type="button" size="sm" onClick={addItem} loading={itemBusy}>
                  Add
                </Button>
              </div>
            </div>
          )}
        </div>

        <div>
          <Label>Booking Source</Label>
          <Select value={bookingSource} onChange={(e) => setBookingSource(e.target.value)}>
            {Object.entries(BOOKING_SOURCE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Notes</Label>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <FieldError message={error ?? undefined} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            Save Changes
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Small pieces shared by the money dialogs below
// ---------------------------------------------------------------------------
function PaymentMethodSelect({ label, value, onChange }: { label: string; value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  return (
    <div>
      <Label>{label}</Label>
      <Select value={value} onChange={(e) => onChange(e.target.value as PaymentMethod)} aria-label={label}>
        {Object.entries(PAYMENT_METHOD_LABELS).map(([method, name]) => (
          <option key={method} value={method}>
            {name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Shown when the answer to a save never came. The save button is gone on
 *  purpose: sending it again could record the money twice. */
function MaybeSavedNotice({ onOpenHistory, onClose }: { onOpenHistory?: () => void; onClose: () => void }) {
  return (
    <div className="space-y-4" role="alert">
      <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
        <p className="font-semibold">We lost the connection.</p>
        <p className="mt-0.5">{MAYBE_SAVED_MESSAGE}</p>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        {onOpenHistory && <Button onClick={onOpenHistory}>Open payment history</Button>}
      </div>
    </div>
  );
}

const statusText = (status: string) => (BOOKING_STATUS_LABELS[status] ?? status).toLowerCase();
const saveTimeout = () => AbortSignal.timeout(SAVE_TIMEOUT_MS);

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------
export function CheckoutDialog({
  booking,
  onClose,
  onDone,
  onOpenHistory,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
  onOpenHistory?: (booking: BookingWithRelations) => void;
}) {
  const [amount, setAmount] = React.useState("");
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [maybeSaved, setMaybeSaved] = React.useState(false);
  // The payment already saved by this dialog. When the check-out itself then
  // fails, the next try must only finish the check-out.
  const [paidNow, setPaidNow] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!booking) return;
    setAmount(String(bookingBalance(booking)));
    setError(null);
    setMaybeSaved(false);
    setPaidNow(null);
  }, [booking]);

  if (!booking) return null;

  const balance = bookingBalance(booking);
  const close = () => {
    if (!saving) onClose();
  };

  const finish = () => {
    toast.success(`${booking.guest?.full_name ?? "Guest"} checked out`);
    onDone();
    onClose();
  };

  const run = async () => {
    let payNow = 0;
    if (paidNow === null && balance > 0) {
      const read = readAmount(amount, balance, `Amount can't exceed the balance of ${formatExact(balance)}`, { allowZero: true });
      if (read.error !== null) return setError(read.error);
      payNow = read.amount;
    }

    // Check the booking as it is right now, before any money is recorded.
    const fresh = await supabase.from("bookings").select("booking_status, advance_paid").eq("id", booking.id).abortSignal(saveTimeout()).maybeSingle();
    if (fresh.error) return setError("Couldn't check the booking, so nothing was saved now. Check your connection and try again.");
    if (!fresh.data) return setError("This booking no longer exists.");
    if (fresh.data.booking_status === "checked_out") return finish();
    if (!isLive(fresh.data)) {
      onDone();
      return setError(`This booking is now ${statusText(fresh.data.booking_status)}, so it can't be checked out. Nothing was changed.`);
    }
    if (payNow > 0 && toPaisa(fresh.data.advance_paid) !== toPaisa(booking.advance_paid)) {
      onDone();
      return setError("The payments on this booking have just changed. Close this and open Check out again to see the new balance.");
    }

    // The final payment goes through the record_payment() database function,
    // the same one the Record Payment dialog uses. It locks the booking,
    // rejects too much, and saves the payment and the new totals in one step.
    if (payNow > 0) {
      const payment = await supabase
        .rpc("record_payment", {
          p_booking_id: booking.id,
          p_amount: payNow,
          p_payment_method: method,
          p_notes: "Final payment at checkout",
        })
        .abortSignal(saveTimeout());
      if (isUnconfirmed(payment)) {
        setMaybeSaved(true);
        onDone();
        return;
      }
      if (payment.error) return setError(payment.error.message);
      setPaidNow(payNow);
      notifyPaymentOnWhatsApp(booking);
    }

    // Only the stay status changes here. The status is checked again at the
    // moment of saving, and .select() tells us if a row really changed.
    const saved = await supabase
      .from("bookings")
      .update({ booking_status: "checked_out" })
      .eq("id", booking.id)
      .in("booking_status", [...LIVE_STATUSES])
      .select("id")
      .abortSignal(saveTimeout());
    if (!saved.error && saved.data.length > 0) return finish();

    onDone();
    if (saved.error) {
      return setError(isUnconfirmed(saved) ? "We lost the connection before the check-out was confirmed. Try again." : saved.error.message);
    }
    const now = await supabase.from("bookings").select("booking_status").eq("id", booking.id).maybeSingle();
    if (now.data?.booking_status === "checked_out") return finish();
    setError(
      now.data && isLive(now.data)
        ? "The booking was not checked out. Your account may not be allowed to change this booking. Ask an admin to check it out."
        : "The booking was not checked out, because it was changed by someone else. Close this and look at it again."
    );
  };

  const confirmCheckout = async () => {
    setSaving(true);
    setError(null);
    await run();
    setSaving(false);
  };

  return (
    <Dialog open={!!booking} onClose={close} title="Confirm Checkout" description={booking.booking_number} className="max-w-sm">
      {maybeSaved ? (
        <MaybeSavedNotice onClose={onClose} onOpenHistory={onOpenHistory && (() => onOpenHistory(booking))} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {booking.guest?.full_name} · Room {booking.room?.room_number}
          </p>

          {paidNow !== null ? (
            <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-500/10 dark:text-green-400">
              The payment of {formatExact(paidNow)} is saved. It will not be recorded again.
            </p>
          ) : balance > 0 ? (
            <>
              <div>
                <Label htmlFor="checkout-amount">Collect Remaining Payment</Label>
                <Input id="checkout-amount" type="number" inputMode="decimal" min={0} max={balance} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <p className="mt-1 text-sm font-medium text-slate-700 dark:text-slate-300">Full balance: {formatExact(balance)}</p>
                <p className="text-xs text-slate-400 dark:text-slate-500">Enter 0 if the guest pays nothing now. The rest is shown as "Unpaid after check-out".</p>
              </div>
              {Number(amount) > 0 && <PaymentMethodSelect label="Payment Method" value={method} onChange={setMethod} />}
            </>
          ) : (
            <p className="rounded-lg bg-green-50 dark:bg-green-500/10 px-3 py-2 text-sm text-green-700">Fully paid — no balance due.</p>
          )}

          <FieldError message={error ?? undefined} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={close} disabled={saving}>
              {paidNow !== null ? "Close" : "Cancel"}
            </Button>
            <Button onClick={confirmCheckout} loading={saving}>
              {paidNow !== null ? "Finish check-out" : "Confirm Checkout"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Cancel a booking early (e.g. a guest booked 5 nights but leaves after 2
// and doesn't want the rest). All server-side validation and totals happen
// inside cancel_booking(): the room is freed immediately (a 'cancelled'
// booking no longer blocks the no_overlapping_room_bookings exclusion
// constraint), and whatever was already paid stays as income. This never
// refunds anything: when money was paid, the next step offers the separate
// Refund action.
// ---------------------------------------------------------------------------
export function CancelBookingDialog({
  booking,
  onClose,
  onDone,
  onRecordRefund,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
  onRecordRefund?: (booking: BookingWithRelations) => void;
}) {
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The booking as the server returned it after cancelling.
  const [cancelled, setCancelled] = React.useState<BookingWithRelations | null>(null);

  React.useEffect(() => {
    setReason("");
    setError(null);
    setCancelled(null);
  }, [booking]);

  if (!booking) return null;

  const room = booking.room?.room_number ?? "—";
  const close = () => {
    if (!saving) onClose();
  };

  const confirmCancel = async () => {
    setError(null);
    setSaving(true);
    const result = await supabase
      .rpc("cancel_booking", { p_booking_id: booking.id, p_reason: reason.trim() || null })
      .abortSignal(saveTimeout());
    setSaving(false);
    if (isUnconfirmed(result)) {
      setError("We lost the connection. The booking may already be cancelled. Close this and check its status first.");
      onDone();
      return;
    }
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onDone();
    const after = { ...booking, ...(result.data as Partial<BookingWithRelations>) };
    if (after.advance_paid > 0 && onRecordRefund) {
      setCancelled(after);
      return;
    }
    toast.success(`${booking.booking_number} cancelled. Room ${room} is free.`);
    onClose();
  };

  if (cancelled && onRecordRefund) {
    return (
      <Dialog open onClose={onClose} title="Booking cancelled" description={booking.booking_number} className="max-w-sm">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Room {room} is free. {formatExact(cancelled.advance_paid)} is kept as income. If you give money back, record it as a refund now.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Done
            </Button>
            <Button onClick={() => onRecordRefund(cancelled)}>
              <Undo2 className="h-4 w-4" /> Record a refund
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open={!!booking} onClose={close} title={`Cancel ${booking.booking_number}?`} className="max-w-sm">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {booking.guest?.full_name} · Room {room} · {formatDate(booking.check_in)} – {formatDate(booking.check_out)}
        </p>

        <div>
          <Label htmlFor="cancel-reason">Reason (optional)</Label>
          <Textarea id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Guest left early, after 2 of 5 nights" />
        </div>

        <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          Room {room} becomes free. The {formatExact(booking.advance_paid)} already paid is kept as income. If you give money back, record a
          refund as well. This cannot be undone.
        </p>

        <FieldError message={error ?? undefined} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={close} disabled={saving}>
            Back
          </Button>
          <Button variant="destructive" onClick={confirmCancel} loading={saving}>
            <Ban className="h-4 w-4" /> Cancel Booking
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Record an additional (due) payment — usable any time, not just checkout.
// The remaining-balance check and all totals are recalculated on the server
// inside the record_payment() Postgres function, so a client can't submit an
// amount that overpays the booking even by editing frontend code.
// ---------------------------------------------------------------------------
export function RecordPaymentDialog({
  booking,
  onClose,
  onDone,
  onOpenHistory,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
  onOpenHistory?: (booking: BookingWithRelations) => void;
}) {
  const [amount, setAmount] = React.useState("");
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [maybeSaved, setMaybeSaved] = React.useState(false);
  const [refunded, setRefunded] = React.useState(0);

  React.useEffect(() => {
    if (!booking) return;
    setAmount("");
    setNotes("");
    setError(null);
    setMaybeSaved(false);
    setRefunded(0);
    // Fill in the full balance, but not after a refund: one tap would then
    // record the refunded money as paid again.
    let stale = false;
    supabase
      .from("transactions")
      .select("amount")
      .eq("booking_id", booking.id)
      .eq("transaction_type", "refund")
      .then(({ data, error: loadError }) => {
        if (stale || loadError) return;
        const total = (data ?? []).reduce((sum, t) => sum + Number(t.amount), 0);
        setRefunded(total);
        if (total === 0) setAmount((typed) => typed || String(bookingBalance(booking)));
      });
    return () => {
      stale = true;
    };
  }, [booking]);

  if (!booking) return null;

  const balance = bookingBalance(booking);
  const fullyPaid = balance <= 0;
  const close = () => {
    if (!saving) onClose();
  };

  const submit = async () => {
    const read = readAmount(amount, balance, `Amount can't exceed the balance of ${formatExact(balance)}`);
    setError(read.error);
    if (read.error !== null) return;
    setSaving(true);
    const result = await supabase
      .rpc("record_payment", {
        p_booking_id: booking.id,
        p_amount: read.amount,
        p_payment_method: method,
        p_notes: notes || null,
      })
      .abortSignal(saveTimeout());
    setSaving(false);
    if (isUnconfirmed(result)) {
      setMaybeSaved(true);
      onDone();
      return;
    }
    if (result.error) {
      setError(result.error.message);
      return;
    }
    toast.success(`Payment of ${formatExact(read.amount)} recorded`);
    notifyPaymentOnWhatsApp(booking);
    onDone();
    onClose();
  };

  return (
    <Dialog open={!!booking} onClose={close} title="Record Payment" description={booking.booking_number} className="max-w-sm">
      {maybeSaved ? (
        <MaybeSavedNotice onClose={onClose} onOpenHistory={onOpenHistory && (() => onOpenHistory(booking))} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {booking.guest?.full_name} · Room {booking.room?.room_number}
          </p>

          {fullyPaid ? (
            <p className="rounded-lg bg-green-50 dark:bg-green-500/10 px-3 py-2 text-sm text-green-700">Fully paid — no balance due.</p>
          ) : (
            <>
              {refunded > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                  {formatExact(refunded)} was refunded on this booking. Record a payment only if the guest has paid again. If the stay is over,
                  cancel the booking instead.
                </p>
              )}
              <div>
                <Label htmlFor="payment-amount">Amount</Label>
                <Input id="payment-amount" type="number" inputMode="decimal" min={0} max={balance} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Balance: {formatExact(balance)}</p>
              </div>
              <PaymentMethodSelect label="Payment Method" value={method} onChange={setMethod} />
              <div>
                <Label htmlFor="payment-notes">Notes (optional)</Label>
                <Textarea id="payment-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Paid remaining balance in cash" />
              </div>
              <FieldError message={error ?? undefined} />
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={close} disabled={saving}>
              {fullyPaid ? "Close" : "Cancel"}
            </Button>
            {!fullyPaid && (
              <Button onClick={submit} loading={saving}>
                <Wallet className="h-4 w-4" /> Record Payment
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Record a refund against a booking — the mirror of RecordPaymentDialog.
// All validation (can't refund more than was actually paid) happens inside
// the record_refund() Postgres function; this dialog just collects input.
// It only records the refund: staff send the money themselves.
// ---------------------------------------------------------------------------
export function RefundDialog({
  booking,
  onClose,
  onDone,
  onOpenHistory,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
  onOpenHistory?: (booking: BookingWithRelations) => void;
}) {
  const [amount, setAmount] = React.useState("");
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [maybeSaved, setMaybeSaved] = React.useState(false);

  React.useEffect(() => {
    setAmount("");
    setNotes("");
    setError(null);
    setMaybeSaved(false);
  }, [booking]);

  if (!booking) return null;

  const paid = Number(booking.advance_paid);
  const close = () => {
    if (!saving) onClose();
  };

  const submit = async () => {
    const read = readAmount(amount, paid, `Amount can't exceed the amount paid (${formatExact(paid)})`);
    setError(read.error);
    if (read.error !== null) return;
    setSaving(true);
    const result = await supabase
      .rpc("record_refund", {
        p_booking_id: booking.id,
        p_amount: read.amount,
        p_payment_method: method,
        p_notes: notes || null,
      })
      .abortSignal(saveTimeout());
    setSaving(false);
    if (isUnconfirmed(result)) {
      setMaybeSaved(true);
      onDone();
      return;
    }
    if (result.error) {
      setError(result.error.message);
      return;
    }
    toast.success(`Refund of ${formatExact(read.amount)} recorded`);
    onDone();
    onClose();
  };

  return (
    <Dialog open={!!booking} onClose={close} title="Record Refund" description={booking.booking_number} className="max-w-sm">
      {maybeSaved ? (
        <MaybeSavedNotice onClose={onClose} onOpenHistory={onOpenHistory && (() => onOpenHistory(booking))} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {booking.guest?.full_name} · Room {booking.room?.room_number}
          </p>
          <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
            Send the money yourself, then record it here.
          </p>
          <div>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="refund-amount">Refund Amount</Label>
              <button
                type="button"
                onClick={() => setAmount(String(paid))}
                className="mb-1.5 text-xs font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
              >
                Refund everything
              </button>
            </div>
            <Input id="refund-amount" type="number" inputMode="decimal" min={0} max={paid} step="0.01" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Amount paid: {formatExact(paid)}</p>
          </div>
          {(isLive(booking) || booking.booking_status === "checked_out") && (
            <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
              The guest will owe this amount again.{" "}
              {isLive(booking) ? "To end the stay, cancel the booking as well." : 'It will be shown as "Unpaid after check-out".'}
            </p>
          )}
          <PaymentMethodSelect label="Refund Method" value={method} onChange={setMethod} />
          <div>
            <Label htmlFor="refund-notes">Reason (optional)</Label>
            <Textarea id="refund-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Early checkout, guest complaint" />
          </div>
          <FieldError message={error ?? undefined} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={submit} loading={saving}>
              <Undo2 className="h-4 w-4" /> Record Refund
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Delete confirmation
// ---------------------------------------------------------------------------
export function DeleteBookingDialog({
  booking,
  onClose,
  onDeleted,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { isAdmin } = useAuth();
  const [loading, setLoading] = React.useState(false);
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setCode("");
    setError(null);
  }, [booking]);

  if (!booking) return null;

  // Admins can delete directly — the "bookings_delete" RLS policy already
  // restricts this to admins, and no authorization code is needed for them.
  if (isAdmin) {
    const confirmDelete = async () => {
      setLoading(true);
      const { error: delError } = await supabase.from("bookings").delete().eq("id", booking.id);
      setLoading(false);
      if (delError) {
        toast.error(delError.message);
        return;
      }
      toast.success("Booking deleted");
      onDeleted();
      onClose();
    };

    return (
      <ConfirmDialog
        open={!!booking}
        onClose={onClose}
        onConfirm={confirmDelete}
        title={`Delete ${booking.booking_number}?`}
        description="This will permanently remove the booking and its payment records. This cannot be undone."
        confirmLabel="Delete"
        destructive
        loading={loading}
      />
    );
  }

  // Receptionists must supply a valid, unexpired, unused code that an admin
  // generated for them. Verification happens entirely server-side inside
  // delete_booking_with_code() — this component never performs the delete
  // itself, so there's no way to bypass the check from the frontend.
  const confirmWithCode = async () => {
    setError(null);
    if (!code.trim()) {
      setError("Enter the authorization code your admin gave you");
      return;
    }
    setLoading(true);
    const { error: rpcError } = await supabase.rpc("delete_booking_with_code", {
      p_booking_id: booking.id,
      p_code: code.trim(),
    });
    setLoading(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    toast.success("Booking deleted");
    onDeleted();
    onClose();
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title={`Delete ${booking.booking_number}?`} className="max-w-sm">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          This will permanently remove the booking and its payment records. Ask your admin for a temporary
          authorization code to continue.
        </p>
        <div>
          <Label>Authorization Code</Label>
          <div className="relative">
            <ShieldCheck className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <Input
              className="pl-9 tracking-widest"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
              maxLength={6}
            />
          </div>
        </div>
        <FieldError message={error ?? undefined} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={confirmWithCode} loading={loading}>
            Delete Booking
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Printable invoice
// ---------------------------------------------------------------------------
export function InvoiceDialog({ booking, onClose }: { booking: BookingWithRelations | null; onClose: () => void }) {
  const [addOns, setAddOns] = React.useState<BookingService[]>([]);
  const [refundTotal, setRefundTotal] = React.useState(0);
  const [downloadingInvoice, setDownloadingInvoice] = React.useState(false);
  const [loadedParts, setLoadedParts] = React.useState(0);
  const ready = loadedParts === 2;

  React.useEffect(() => {
    if (!booking) return;
    // Both feed into the printed invoice total, so a failed fetch here isn't
    // cosmetic — it could print a financial document that's missing add-ons
    // or a refund deduction. So block printing until both have loaded.
    setAddOns([]);
    setRefundTotal(0);
    setLoadedParts(0);
    const loaded = () => setLoadedParts((n) => n + 1);
    let stale = false;
    supabase
      .from("booking_services")
      .select("*")
      .eq("booking_id", booking.id)
      .then(({ data, error }) => {
        if (stale) return;
        if (error) return void toast.error("Couldn't load add-ons for the invoice: " + error.message);
        setAddOns((data as BookingService[]) ?? []);
        loaded();
      });
    supabase
      .from("transactions")
      .select("amount")
      .eq("booking_id", booking.id)
      .eq("transaction_type", "refund")
      .then(({ data, error }) => {
        if (stale) return;
        if (error) return void toast.error("Couldn't load refund total for the invoice: " + error.message);
        setRefundTotal((data ?? []).reduce((s, t) => s + Number(t.amount), 0));
        loaded();
      });
    return () => {
      stale = true;
    };
  }, [booking]);

  if (!booking) return null;

  const invoice = invoiceContent(booking, addOns, refundTotal);

  const downloadInvoiceAsPdf = async () => {
    if (downloadingInvoice) return;
    setDownloadingInvoice(true);
    try {
      // Drawn directly with jsPDF (rects/lines/text/autoTable), NOT a
      // screenshot of the on-screen invoice — that used html2canvas to
      // rasterize the DOM, but this invoice is laid out with flexbox/grid
      // throughout, and html2canvas-style libraries hand-roll CSS layout
      // rather than using a real browser engine, so it collapsed the whole
      // invoice into an unstyled stack of plain text with no colors, no
      // borders, no table grid. A hand-drawn PDF can't have that failure
      // mode since every element is placed at an exact coordinate.
      const { downloadInvoicePdf } = await import("@/lib/export-invoice-pdf");
      downloadInvoicePdf(booking, addOns, refundTotal);
    } catch (err) {
      toast.error("Couldn't download the invoice: " + ((err as Error).message ?? "unknown error"));
    } finally {
      setDownloadingInvoice(false);
    }
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title="Invoice" className="max-w-xl">
      <div id="invoice-print" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-sm sm:p-8">
        {/* Letterhead */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-navy-700 pb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-navy-500 to-navy-700 text-white shadow-sm">
              <Building2 className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xl font-semibold leading-tight text-slate-900">Jikmis Apartment</p>
              <p className="text-xs text-slate-400">Front desk reservations &amp; guest services</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-2xl font-semibold uppercase tracking-wide text-navy-700">Invoice</p>
            <p className="mt-1 text-xs text-slate-400">Invoice No.</p>
            <p className="font-mono text-sm font-semibold text-slate-800">{booking.booking_number}</p>
          </div>
        </div>

        {/* Meta row: dates + status */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Info label="Issue Date" value={formatDate(booking.created_at)} />
            <Info label="Source" value={BOOKING_SOURCE_LABELS[booking.booking_source]} />
          </div>
          <Badge tone={invoice.status.tone} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide">
            {invoice.status.label}
          </Badge>
        </div>

        {/* Billed to / stay details */}
        <div className="mt-6 grid grid-cols-1 gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
              <User className="h-3.5 w-3.5" /> Billed To
            </p>
            <Info label="Guest" value={booking.guest?.full_name} />
            <div className="mt-2">
              <Info label="Phone" value={booking.guest?.phone ?? "—"} />
            </div>
          </div>
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
              <DoorClosed className="h-3.5 w-3.5" /> Stay Details
            </p>
            <Info label="Room" value={`${booking.room?.room_number} · ${booking.room?.room_type}`} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Info label="Check-in" value={formatDate(booking.check_in)} />
              <Info label="Check-out" value={formatDate(booking.check_out)} />
            </div>
          </div>
        </div>

        {/* Itemized charges */}
        <div className="mt-6 overflow-hidden rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-navy-700 text-left text-xs font-semibold uppercase tracking-wide text-white">
                <th className="px-3 py-2.5">Description</th>
                <th className="px-3 py-2.5 text-center">Qty</th>
                <th className="px-3 py-2.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoice.charges.map((c, i) => (
                <tr key={i} className={i % 2 === 0 ? undefined : "bg-slate-50/60"}>
                  <td className="px-3 py-2.5 text-slate-700">{c.description}</td>
                  <td className="px-3 py-2.5 text-center text-slate-500">{c.quantity}</td>
                  <td className="px-3 py-2.5 text-right font-medium text-slate-800">{formatExact(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="mt-5 flex justify-end">
          <div className="w-full max-w-xs space-y-1.5">
            {invoice.lines.map((l) => (
              <div key={l.label} className="flex justify-between">
                <span className="text-slate-500">{l.label}</span>
                <span className={cn("font-medium", l.minus && l.refund ? "text-rose-600" : "text-slate-800")}>
                  {l.minus ? "−" : ""}
                  {formatExact(l.amount)}
                </span>
              </div>
            ))}
            <div
              className={cn(
                "mt-2 flex items-center justify-between rounded-lg px-3 py-2.5 text-base font-semibold",
                invoice.balance <= 0 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
              )}
            >
              <span className="flex items-center gap-1.5">
                {invoice.balance <= 0 && <CheckCircle2 className="h-4 w-4" />}
                Balance due
              </span>
              <span>{formatExact(invoice.balance)}</span>
            </div>
          </div>
        </div>

        <div className="mt-6 border-t border-dashed border-slate-200 pt-4 text-center">
          <p className="text-sm font-medium text-slate-600">Thank you for staying with Jikmis Apartment!</p>
          <p className="mt-1 text-xs text-slate-400">
            This is a computer-generated invoice and does not require a signature. For questions about this invoice, please contact the front desk.
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2 print:hidden">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        <Button variant="outline" onClick={downloadInvoiceAsPdf} loading={downloadingInvoice} disabled={!ready}>
          <Download className="h-4 w-4" /> Download PDF
        </Button>
        <Button onClick={() => window.print()} disabled={!ready}>
          <Printer className="h-4 w-4" /> Print
        </Button>
      </div>
    </Dialog>
  );
}
