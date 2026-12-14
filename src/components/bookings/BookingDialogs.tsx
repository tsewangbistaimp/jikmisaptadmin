import * as React from "react";
import { toast } from "sonner";
import { Share2, Printer, Building2, Wallet, ShieldCheck, IdCard, ImagePlus, Loader2, Plus, Trash2, Undo2, CheckCircle2, User, DoorClosed, Download, Ban } from "lucide-react";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, Select, Textarea, FieldError } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency, formatDate, formatDateTime, cn } from "@/lib/utils";
import { BOOKING_SOURCE_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { paymentStatusTone, bookingStatusTone } from "@/lib/badge-tones";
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
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onRecordPayment?: (booking: BookingWithRelations) => void;
  onRecordRefund?: (booking: BookingWithRelations) => void;
}) {
  const [transactions, setTransactions] = React.useState<TransactionWithStaff[]>([]);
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
        if (error) toast.error("Couldn't load payment history: " + error.message);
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
        <div className="flex items-center gap-2">
          <Badge tone={bookingStatusTone(booking.booking_status)} className="capitalize">
            {booking.booking_status.replace("_", " ")}
          </Badge>
          <Badge tone={paymentStatusTone(booking.payment_status)} className="capitalize">
            {booking.payment_status}
          </Badge>
          {canShareMessage(booking) && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => setReminding(true)}>
              <Share2 className="h-3.5 w-3.5" /> Share message
            </Button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 text-sm">
          <Info label="Guest" value={booking.guest?.full_name} />
          <Info label="Phone" value={booking.guest?.phone ?? "—"} />
          <Info label="Room" value={`${booking.room?.room_number} · ${booking.room?.room_type}`} />
          <Info label="Guests" value={String(booking.guest_count)} />
          <Info label="Check-in" value={formatDate(booking.check_in)} />
          <Info label="Check-out" value={formatDate(booking.check_out)} />
          <Info label="Nights" value={String(booking.nights)} />
          <Info label="Source" value={BOOKING_SOURCE_LABELS[booking.booking_source]} />
          <Info label="Total" value={formatCurrency(booking.total_amount)} />
          <Info label="Paid" value={formatCurrency(booking.advance_paid)} />
          <Info label="Balance" value={formatCurrency(booking.remaining_balance)} />
          <Info label="Method" value={booking.payment_method ? PAYMENT_METHOD_LABELS[booking.payment_method] : "—"} />
          {booking.discount > 0 && <Info label="Discount" value={formatCurrency(booking.discount)} />}
          {booking.tax > 0 && <Info label="Tax" value={formatCurrency(booking.tax)} />}
        </div>

        <div>
          <p className="mb-2 flex items-center gap-1 text-xs font-medium uppercase text-slate-400 dark:text-slate-500">
            <IdCard className="h-3.5 w-3.5" /> Guest ID
          </p>
          <input ref={idFileInputRef} type="file" accept="image/*" className="hidden" onChange={handleIdPhotoChange} />
          {idPhotoUrl ? (
            <div className="flex items-center gap-3">
              <a href={idPhotoUrl} target="_blank" rel="noreferrer">
                <img src={idPhotoUrl} alt="Guest ID" className="h-20 w-20 rounded-lg object-cover ring-1 ring-slate-200 hover:opacity-90" />
              </a>
              <button
                type="button"
                onClick={() => idFileInputRef.current?.click()}
                disabled={idPhotoUploading}
                className="text-sm font-medium text-brand-600 hover:text-brand-700 disabled:opacity-50"
              >
                {idPhotoUploading ? "Uploading…" : "Replace photo"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => idFileInputRef.current?.click()}
              disabled={idPhotoUploading}
              className="flex h-20 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-brand-200 bg-brand-50/40 text-brand-500 hover:border-brand-300 hover:bg-brand-50"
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
            <p className="text-xs font-medium uppercase text-slate-400 dark:text-slate-500">Notes</p>
            <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{booking.notes}</p>
          </div>
        )}

        {addOns.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase text-slate-400 dark:text-slate-500">Services & Add-ons</p>
            <ul className="space-y-1.5">
              {addOns.map((a) => (
                <li key={a.id} className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm">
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
            <p className="text-xs font-medium uppercase text-slate-400 dark:text-slate-500">Payment History</p>
            <div className="flex flex-wrap items-center gap-3">
              {onRecordRefund && booking.advance_paid > 0 && (
                <button
                  onClick={() => onRecordRefund(booking)}
                  className="flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700"
                >
                  <Undo2 className="h-3.5 w-3.5" /> Refund
                </button>
              )}
              {onRecordPayment && booking.remaining_balance > 0 && (booking.booking_status === "confirmed" || booking.booking_status === "checked_in") && (
                <button
                  onClick={() => onRecordPayment(booking)}
                  className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700"
                >
                  <Wallet className="h-3.5 w-3.5" /> Record Payment
                </button>
              )}
            </div>
          </div>
          {transactions.length === 0 ? (
            <p className="text-sm text-slate-400 dark:text-slate-500">No payments recorded yet.</p>
          ) : (
            <ul className="space-y-2">
              {transactions.map((t) => {
                const isRefund = t.transaction_type === "refund";
                return (
                  <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-800 dark:text-slate-200 capitalize">
                        {t.transaction_type} · {PAYMENT_METHOD_LABELS[t.payment_method]}
                      </p>
                      <p className="truncate text-xs text-slate-400 dark:text-slate-500">
                        {formatDateTime(t.created_at)}
                        {t.staff?.full_name ? ` · recorded by ${t.staff.full_name}` : ""}
                      </p>
                    </div>
                    <p className={`shrink-0 font-semibold ${isRefund ? "text-rose-600" : "text-slate-900 dark:text-slate-100"}`}>
                      {isRefund ? "-" : ""}
                      {formatCurrency(t.amount)}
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
    if (new Date(checkOut) <= new Date(checkIn)) {
      setError("Check-out must be after check-in");
      return;
    }
    if (totalAmount < booking.advance_paid) {
      setError("Total amount can't be less than the amount already paid");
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

    const { error } = await supabase
      .from("bookings")
      .update({
        check_in: checkIn,
        check_out: checkOut,
        total_amount: totalAmount,
        discount: discount || 0,
        tax: tax || 0,
        notes: notes || null,
        booking_source: bookingSource,
      })
      .eq("id", booking.id);
    setSaving(false);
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
            <p className="mt-1.5 text-xs text-slate-400">Changes the name on this guest's profile, so their other bookings show it too.</p>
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
        <div>
          <Label>Total Amount</Label>
          <Input type="number" min={0} value={totalAmount} onChange={(e) => setTotalAmount(Number(e.target.value))} />
          <p className="mt-1.5 text-xs text-slate-400">Updates automatically when you add or remove an item below.</p>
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
        <p className="-mt-2 text-xs text-slate-400">Shown on the invoice as line items. Adjust Total Amount above to match if needed.</p>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label className="mb-0">Services & Add-ons</Label>
            {!addingItem && (
              <button
                type="button"
                onClick={() => setAddingItem(true)}
                className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add Item
              </button>
            )}
          </div>

          {addOns.length > 0 && (
            <ul className="mb-2 space-y-1.5">
              {addOns.map((a) => (
                <li key={a.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-900">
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
                      className="text-slate-400 hover:text-red-500 disabled:opacity-50"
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
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${itemMode === "catalog" ? "bg-brand-500 text-white" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}
                >
                  From catalog
                </button>
                <button
                  type="button"
                  onClick={() => setItemMode("custom")}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${itemMode === "custom" ? "bg-brand-500 text-white" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}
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
// Checkout
// ---------------------------------------------------------------------------
export function CheckoutDialog({
  booking,
  onClose,
  onDone,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = React.useState(0);
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (booking) setAmount(booking.remaining_balance);
  }, [booking]);

  if (!booking) return null;

  const confirmCheckout = async () => {
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error("Enter a valid amount (0 or more)");
      return;
    }
    setSaving(true);
    let paymentRecorded = false;
    try {
      // The final payment goes through the record_payment() database
      // function, the same one the Record Payment dialog uses. It locks the
      // booking, rejects amounts larger than the remaining balance, inserts
      // the transaction and updates advance_paid/payment_status in one
      // atomic step, so the browser never calculates or writes money totals.
      if (amount > 0) {
        const { error: paymentError } = await supabase.rpc("record_payment", {
          p_booking_id: booking.id,
          p_amount: amount,
          p_payment_method: method,
          p_notes: "Final payment at checkout",
        });
        if (paymentError) throw paymentError;
        paymentRecorded = true;
      }

      // Only the stay status changes here; no money columns are written.
      const { error: bookingError } = await supabase
        .from("bookings")
        .update({ booking_status: "checked_out" })
        .eq("id", booking.id);
      if (bookingError) throw bookingError;

      // Room availability is calculated from booking dates, so once a
      // booking is checked out it no longer blocks any future date range —
      // no room status needs to change here.

      toast.success(`${booking.guest?.full_name} checked out`);
      if (paymentRecorded) notifyPaymentOnWhatsApp(booking);
      onDone();
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : (err as { message?: string })?.message ?? "Checkout failed";
      if (paymentRecorded) {
        // The payment is safely saved; only the status change failed.
        // Refresh so the list shows the new balance, and let staff retry.
        toast.error(`Payment was recorded, but checkout did not finish: ${message}. Please try Checkout again.`);
        onDone();
      } else {
        toast.error(message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title="Confirm Checkout" description={booking.booking_number} className="max-w-sm">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {booking.guest?.full_name} · Room {booking.room?.room_number}
        </p>

        {booking.remaining_balance > 0 ? (
          <>
            <div>
              <Label>Collect Remaining Payment</Label>
              <Input type="number" min={0} max={booking.remaining_balance} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Outstanding balance: {formatCurrency(booking.remaining_balance)}</p>
            </div>
            {amount > 0 && (
              <div>
                <Label>Payment Method</Label>
                <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </>
        ) : (
          <p className="rounded-lg bg-green-50 dark:bg-green-500/10 px-3 py-2 text-sm text-green-700">Fully paid — no balance due.</p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={confirmCheckout} loading={saving}>
            Confirm Checkout
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Cancel a booking early (e.g. a guest booked 5 nights but leaves after 2
// and doesn't want the rest). All server-side validation and totals happen
// inside cancel_booking(): the room is freed immediately (a 'cancelled'
// booking no longer blocks the no_overlapping_room_bookings exclusion
// constraint), and whatever was already paid stays as non-refundable
// revenue — total_amount is clipped down to advance_paid so the remaining
// balance is waived, not owed. This does not refund anything; use the
// separate Refund action for that.
// ---------------------------------------------------------------------------
export function CancelBookingDialog({
  booking,
  onClose,
  onDone,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setReason("");
    setError(null);
  }, [booking]);

  if (!booking) return null;

  const confirmCancel = async () => {
    setError(null);
    setSaving(true);
    const { error: rpcError } = await supabase.rpc("cancel_booking", {
      p_booking_id: booking.id,
      p_reason: reason.trim() || null,
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    toast.success(`${booking.booking_number} cancelled — room is now free for those dates`);
    onDone();
    onClose();
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title={`Cancel ${booking.booking_number}?`} className="max-w-sm">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {booking.guest?.full_name} · Room {booking.room?.room_number} · {formatDate(booking.check_in)} – {formatDate(booking.check_out)}
        </p>

        <div className="space-y-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2.5 text-sm">
          <p className="flex items-center justify-between text-slate-600 dark:text-slate-400">
            <span>Already paid (kept as revenue)</span>
            <span className="font-medium text-slate-900 dark:text-slate-100">{formatCurrency(booking.advance_paid)}</span>
          </p>
          {booking.remaining_balance > 0 && (
            <p className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span>Remaining balance (will be waived)</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">{formatCurrency(booking.remaining_balance)}</span>
            </p>
          )}
        </div>

        <p className="text-xs text-slate-400 dark:text-slate-500">
          The room becomes available for these dates immediately. This does not refund anything already paid — the payment is treated as
          non-refundable and stays in revenue. Use Refund separately if money actually needs to go back.
        </p>

        <div>
          <Label>Reason (optional)</Label>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Guest checked out early, staying 2 of 5 nights" />
        </div>

        <FieldError message={error ?? undefined} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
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
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = React.useState(0);
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (booking) {
      setAmount(booking.remaining_balance);
      setNotes("");
      setError(null);
    }
  }, [booking]);

  if (!booking) return null;

  const fullyPaid = booking.remaining_balance <= 0;

  const submit = async () => {
    setError(null);
    if (!amount || amount <= 0) {
      setError("Enter an amount greater than zero");
      return;
    }
    if (amount > booking.remaining_balance) {
      setError(`Amount can't exceed the remaining balance of ${formatCurrency(booking.remaining_balance)}`);
      return;
    }
    setSaving(true);
    const { error: rpcError } = await supabase.rpc("record_payment", {
      p_booking_id: booking.id,
      p_amount: amount,
      p_payment_method: method,
      p_notes: notes || null,
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    toast.success(`Payment of ${formatCurrency(amount)} recorded`);
    notifyPaymentOnWhatsApp(booking);
    onDone();
    onClose();
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title="Record Payment" description={booking.booking_number} className="max-w-sm">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {booking.guest?.full_name} · Room {booking.room?.room_number}
        </p>

        {fullyPaid ? (
          <p className="rounded-lg bg-green-50 dark:bg-green-500/10 px-3 py-2 text-sm text-green-700">Fully paid — no balance due.</p>
        ) : (
          <>
            <div>
              <Label>Amount</Label>
              <Input
                type="number"
                min={0}
                max={booking.remaining_balance}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                Outstanding balance: {formatCurrency(booking.remaining_balance)}
              </p>
            </div>
            <div>
              <Label>Payment Method</Label>
              <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Notes (optional)</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Paid remaining balance in cash" />
            </div>
            <FieldError message={error ?? undefined} />
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            {fullyPaid ? "Close" : "Cancel"}
          </Button>
          {!fullyPaid && (
            <Button onClick={submit} loading={saving}>
              <Wallet className="h-4 w-4" /> Record Payment
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Record a refund against a booking — the mirror of RecordPaymentDialog.
// All validation (can't refund more than was actually paid) happens inside
// the record_refund() Postgres function; this dialog just collects input.
// ---------------------------------------------------------------------------
export function RefundDialog({
  booking,
  onClose,
  onDone,
}: {
  booking: BookingWithRelations | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = React.useState(0);
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (booking) {
      setAmount(booking.advance_paid);
      setNotes("");
      setError(null);
    }
  }, [booking]);

  if (!booking) return null;

  const submit = async () => {
    setError(null);
    if (!amount || amount <= 0) {
      setError("Enter an amount greater than zero");
      return;
    }
    if (amount > booking.advance_paid) {
      setError(`Amount can't exceed the amount paid (${formatCurrency(booking.advance_paid)})`);
      return;
    }
    setSaving(true);
    const { error: rpcError } = await supabase.rpc("record_refund", {
      p_booking_id: booking.id,
      p_amount: amount,
      p_payment_method: method,
      p_notes: notes || null,
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    toast.success(`Refund of ${formatCurrency(amount)} recorded`);
    onDone();
    onClose();
  };

  return (
    <Dialog open={!!booking} onClose={onClose} title="Record Refund" description={booking.booking_number} className="max-w-sm">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {booking.guest?.full_name} · Room {booking.room?.room_number}
        </p>
        <div>
          <Label>Refund Amount</Label>
          <Input
            type="number"
            min={0}
            max={booking.advance_paid}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
          />
          <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Amount paid so far: {formatCurrency(booking.advance_paid)}</p>
        </div>
        <div>
          <Label>Refund Method</Label>
          <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Reason (optional)</Label>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Early checkout, guest complaint" />
        </div>
        <FieldError message={error ?? undefined} />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={submit} loading={saving}>
            <Undo2 className="h-4 w-4" /> Record Refund
          </Button>
        </div>
      </div>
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
            <ShieldCheck className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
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

  React.useEffect(() => {
    if (!booking) return;
    // Both feed into the printed invoice total, so a failed fetch here isn't
    // cosmetic — it could print a financial document that's missing add-ons
    // or a refund deduction. Surface it instead of silently printing wrong.
    supabase
      .from("booking_services")
      .select("*")
      .eq("booking_id", booking.id)
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load add-ons for the invoice: " + error.message);
        setAddOns((data as BookingService[]) ?? []);
      });
    supabase
      .from("transactions")
      .select("amount")
      .eq("booking_id", booking.id)
      .eq("transaction_type", "refund")
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load refund total for the invoice: " + error.message);
        setRefundTotal((data ?? []).reduce((s, t) => s + Number(t.amount), 0));
      });
  }, [booking]);

  if (!booking) return null;

  const addOnsTotal = addOns.reduce((sum, a) => sum + a.unit_price * a.quantity, 0);
  const roomCharge = Math.max(booking.total_amount - addOnsTotal, 0);
  const ratePerNight = booking.nights > 0 ? roomCharge / booking.nights : roomCharge;
  // "Net revenue" — total charged minus discount minus anything refunded back
  // to the guest. There's no per-booking cost basis tracked in this system
  // (no room-cost or allocated-expense data), so this is an honest revenue
  // figure rather than a fabricated profit/margin number.
  const netRevenue = booking.total_amount - booking.discount - refundTotal;

  const isPaidInFull = booking.remaining_balance <= 0;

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
          <Badge tone={isPaidInFull ? "green" : paymentStatusTone(booking.payment_status)} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide">
            {isPaidInFull ? "Paid in Full" : booking.payment_status === "partial" ? "Partially Paid" : "Unpaid"}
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
              <tr>
                <td className="px-3 py-2.5 text-slate-700">
                  Room Charge <span className="text-xs text-slate-400">({formatCurrency(ratePerNight)}/night)</span>
                </td>
                <td className="px-3 py-2.5 text-center text-slate-500">{booking.nights}</td>
                <td className="px-3 py-2.5 text-right font-medium text-slate-800">{formatCurrency(roomCharge)}</td>
              </tr>
              {addOns.map((a, i) => (
                <tr key={a.id} className={i % 2 === 0 ? undefined : "bg-slate-50/60"}>
                  <td className="px-3 py-2.5 text-slate-700">{a.name}</td>
                  <td className="px-3 py-2.5 text-center text-slate-500">{a.quantity}</td>
                  <td className="px-3 py-2.5 text-right font-medium text-slate-800">{formatCurrency(a.unit_price * a.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="mt-5 flex justify-end">
          <div className="w-full max-w-xs space-y-1.5">
            {booking.discount > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">Discount</span>
                <span className="font-medium text-slate-800">-{formatCurrency(booking.discount)}</span>
              </div>
            )}
            {booking.tax > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">Tax</span>
                <span className="font-medium text-slate-800">+{formatCurrency(booking.tax)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-500">Total Amount</span>
              <span className="font-medium text-slate-800">{formatCurrency(booking.total_amount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Amount Paid</span>
              <span className="font-medium text-slate-800">{formatCurrency(booking.advance_paid)}</span>
            </div>
            {refundTotal > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">Refunded</span>
                <span className="font-medium text-rose-600">-{formatCurrency(refundTotal)}</span>
              </div>
            )}
            <div
              className={cn(
                "mt-2 flex items-center justify-between rounded-lg px-3 py-2.5 text-base font-semibold",
                isPaidInFull ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
              )}
            >
              <span className="flex items-center gap-1.5">
                {isPaidInFull && <CheckCircle2 className="h-4 w-4" />}
                {isPaidInFull ? "Paid in Full" : "Balance Due"}
              </span>
              <span>{isPaidInFull ? formatCurrency(0) : formatCurrency(booking.remaining_balance)}</span>
            </div>
            <div className="flex justify-between pt-1 text-xs text-slate-400">
              <span>Net Revenue (after discount &amp; refunds)</span>
              <span>{formatCurrency(netRevenue)}</span>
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
      <div className="mt-5 flex justify-end gap-2 print:hidden">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        <Button variant="outline" onClick={downloadInvoiceAsPdf} loading={downloadingInvoice}>
          <Download className="h-4 w-4" /> Download PDF
        </Button>
        <Button onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Print
        </Button>
      </div>
    </Dialog>
  );
}
