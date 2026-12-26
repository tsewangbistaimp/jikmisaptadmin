import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Phone, Pencil, Plus, Globe, IdCard, Image as ImageIcon, ImagePlus, Loader2, Receipt, KeyRound, Eye, EyeOff, Copy, FileText } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, SearchField, Textarea, FieldError } from "@/components/ui/input";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { DetailCard, DetailColumns, DetailScreen, RoundButton } from "@/components/ui/detail";
import { Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { MoreSection } from "@/components/ui/choice";
import { usePageSearch } from "@/components/layout/page-search";
import { ExportMenu } from "@/components/ui/export-menu";
import { InvoiceDialog } from "@/components/bookings/BookingDialogs";
import { supabase } from "@/lib/supabase";
import { formatCurrency, formatDate, formatDateTime, formatExact, nightsText, cn } from "@/lib/utils";
import { amountToCollect, bookingBalance, netTransactionAmount, unpaidAfterCheckout } from "@/lib/money";
import { fetchAll } from "@/lib/fetch-all";
import { bookingStatusTone } from "@/lib/badge-tones";
import { BOOKING_STATUS_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { guestFormSchema, type GuestFormValues } from "@/lib/schemas";
import type { Booking, BookingWithRelations, Guest, Room, Transaction } from "@/lib/database.types";

export default function Guests() {
  const [searchParams] = useSearchParams();
  const [guests, setGuests] = React.useState<Guest[]>([]);
  const [loading, setLoading] = React.useState(true);
  // The search field is in the red bar on a phone, and on this page on a computer.
  const { query, setQuery } = usePageSearch();
  const [selected, setSelected] = React.useState<Guest | null>(null);
  const [editing, setEditing] = React.useState<Guest | null>(null);
  const [invoicing, setInvoicing] = React.useState<BookingWithRelations | null>(null);

  const load = React.useCallback(async () => {
    try {
      setGuests(await fetchAll<Guest>((from, to) => supabase.from("guests").select("*").order("full_name").order("id").range(from, to)));
    } catch {
      toast.error("Couldn't load the guests. Check your connection and refresh.");
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  React.useEffect(() => () => setQuery(""), [setQuery]);

  React.useEffect(() => {
    const highlight = searchParams.get("highlight");
    if (highlight && guests.length) {
      const g = guests.find((x) => x.id === highlight);
      if (g) setSelected(g);
    }
  }, [searchParams, guests]);

  // Keep the open profile dialog in sync with the latest row after a save,
  // instead of it showing stale data until the user closes and reopens it.
  React.useEffect(() => {
    if (!selected) return;
    const fresh = guests.find((g) => g.id === selected.id);
    if (fresh && fresh !== selected) setSelected(fresh);
  }, [guests, selected]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return guests;
    return guests.filter(
      (g) =>
        g.full_name.toLowerCase().includes(q) ||
        g.phone?.toLowerCase().includes(q) ||
        g.passport_number?.toLowerCase().includes(q)
    );
  }, [guests, query]);

  const groups = React.useMemo(() => groupByFirstLetter(filtered), [filtered]);

  return (
    <div className="space-y-5">
      <div className="max-md:sr-only">
        <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-bold text-slate-900 dark:text-slate-100">Guests</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">{guests.length} guests. Tap a guest to see everything.</p>
      </div>

      <SearchField value={query} onChange={setQuery} placeholder="Name, phone or ID number" label="Search guests" className="max-md:hidden" />

      {loading ? (
        <Card>
          <PageLoader />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState title="No guests found" description="Guests are created automatically from new bookings." />
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map(([letter, rows]) => (
            <section key={letter} aria-label={letter}>
              <h2 className="px-2 pb-2 text-[13px] font-bold text-slate-500 dark:text-slate-400">{letter}</h2>
              <div className="app-card divide-y divide-slate-100 rounded-3xl border border-transparent bg-white px-4 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {rows.map((g) => (
                  <GuestRow key={g.id} guest={g} onOpen={() => setSelected(g)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <GuestProfileDialog
        guest={selected}
        onClose={() => setSelected(null)}
        onEdit={(g) => setEditing(g)}
        onInvoice={(b) => setInvoicing(b)}
      />

      <GuestEditDialog
        guest={editing}
        open={!!editing}
        onClose={() => setEditing(null)}
        onSaved={load}
      />

      <InvoiceDialog booking={invoicing} onClose={() => setInvoicing(null)} />
    </div>
  );
}

/** Guests under the first letter of their name, like a phone's contact list. */
function groupByFirstLetter(guests: Guest[]): [string, Guest[]][] {
  const groups = new Map<string, Guest[]>();
  for (const g of guests) {
    const letter = (Array.from(g.full_name.trim())[0] ?? "#").toUpperCase();
    groups.set(letter, [...(groups.get(letter) ?? []), g]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
}

function GuestRow({ guest: g, onOpen }: { guest: Guest; onOpen: () => void }) {
  return (
    <div className="flex items-center gap-3 py-4">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-4 rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400"
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-lg font-bold text-brand-600 dark:text-brand-400">
          {(Array.from(g.full_name.trim())[0] ?? "#").toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-bold tracking-[-0.01em] text-slate-900 dark:text-slate-100">{g.full_name}</span>
          <span className="block truncate text-[13px] text-slate-500 dark:text-slate-400">
            {[g.phone, g.nationality].filter(Boolean).join(" · ") || "No phone saved"}
          </span>
        </span>
        <span className="hidden shrink-0 text-right text-[13px] text-slate-500 sm:block dark:text-slate-400">
          <span className="block">
            {g.guest_count} {g.guest_count === 1 ? "person" : "people"}
          </span>
          <span className="block">{g.passport_number ? `ID ${g.passport_number}` : "No ID saved"}</span>
        </span>
      </button>
      {g.phone && (
        <a
          href={`tel:${g.phone.replace(/[^\d+]/g, "")}`}
          aria-label={`Call ${g.full_name}`}
          title={`Call ${g.full_name}`}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-900 transition-colors hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        >
          <Phone className="h-5 w-5" />
        </a>
      )}
    </div>
  );
}

function GuestProfileDialog({
  guest,
  onClose,
  onEdit,
  onInvoice,
}: {
  guest: Guest | null;
  onClose: () => void;
  onEdit: (guest: Guest) => void;
  onInvoice: (booking: BookingWithRelations) => void;
}) {
  const [bookings, setBookings] = React.useState<(Booking & { room: Room })[]>([]);
  const [transactions, setTransactions] = React.useState<Transaction[]>([]);
  // "ready" only when both lists are here: never show a wrong balance.
  const [status, setStatus] = React.useState<"loading" | "failed" | "ready">("loading");
  const [attempt, setAttempt] = React.useState(0);
  const [idPhotoUrl, setIdPhotoUrl] = React.useState<string | null>(null);
  const guestId = guest?.id;

  React.useEffect(() => {
    setStatus("loading");
    if (!guestId) return;
    let stale = false;
    Promise.all([
      supabase.from("bookings").select("*, room:rooms(*)").eq("guest_id", guestId).order("created_at", { ascending: false }),
      supabase.from("transactions").select("*").eq("guest_id", guestId).order("created_at", { ascending: false }),
    ]).then(([b, t]) => {
      if (stale) return;
      setBookings((b.data as (Booking & { room: Room })[]) ?? []);
      setTransactions((t.data as Transaction[]) ?? []);
      setStatus(b.error || t.error ? "failed" : "ready");
    });
    return () => {
      stale = true;
    };
  }, [guestId, attempt]);

  // Show the guest ID photo the receptionist captured during booking, the
  // same way it's shown on the booking detail view — signed URL, since the
  // guest-documents bucket is private.
  React.useEffect(() => {
    if (!guest?.id_document_path) {
      setIdPhotoUrl(null);
      return;
    }
    supabase.storage
      .from("guest-documents")
      .createSignedUrl(guest.id_document_path, 3600)
      .then(({ data }) => setIdPhotoUrl(data?.signedUrl ?? null));
  }, [guest]);

  if (!guest) return null;

  const payments = transactions.filter((t) => t.transaction_type !== "refund");
  const refunds = transactions.filter((t) => t.transaction_type === "refund");
  const totalPayments = payments.reduce((s, t) => s + Number(t.amount), 0);
  const totalRefunded = refunds.reduce((s, t) => s + Number(t.amount), 0);
  const totalSpending = totalPayments - totalRefunded;

  const totalVisits = bookings.length;
  const outstanding = bookings.reduce((s, b) => s + amountToCollect(b), 0);
  const unpaidLeft = bookings.reduce((s, b) => s + unpaidAfterCheckout(b), 0);
  const current = bookings.find((b) => b.booking_status === "checked_in");

  const exportStatementCsv = () => {
    const header = ["Date", "Type", "Booking", "Method", "Amount"];
    const rows = transactions.map((t) => [
      formatDateTime(t.created_at),
      t.transaction_type,
      bookings.find((b) => b.id === t.booking_id)?.booking_number ?? "",
      PAYMENT_METHOD_LABELS[t.payment_method],
      netTransactionAmount(t),
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `guest-statement-${guest.full_name.replace(/\s+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportStatementExcel = async () => {
    const { downloadExcelWorkbook } = await import("@/lib/export-excel");
    downloadExcelWorkbook(`guest-statement-${guest.full_name.replace(/\s+/g, "-")}.xlsx`, [
      {
        name: "Statement",
        columns: [
          { header: "Date", key: "date" },
          { header: "Type", key: "type" },
          { header: "Booking", key: "booking" },
          { header: "Method", key: "method" },
          { header: "Amount", key: "amount", numeric: true },
        ],
        rows: transactions.map((t) => ({
          date: formatDateTime(t.created_at),
          type: t.transaction_type,
          booking: bookings.find((b) => b.id === t.booking_id)?.booking_number ?? "",
          method: PAYMENT_METHOD_LABELS[t.payment_method],
          amount: netTransactionAmount(t),
        })),
      },
    ]);
  };

  const exportStatementPdf = async () => {
    const { downloadPdfReport } = await import("@/lib/export-pdf");
    downloadPdfReport({
      title: "Guest Statement",
      subtitle: `${guest.full_name} · ${guest.phone ?? "—"}`,
      summary: [
        { label: "Total Spending", value: formatCurrency(totalSpending), tone: "positive" },
        { label: "Outstanding Balance", value: formatExact(outstanding), tone: outstanding > 0 ? "negative" : "default" },
        ...(unpaidLeft > 0 ? [{ label: "Unpaid after check-out", value: formatExact(unpaidLeft), tone: "negative" as const }] : []),
        { label: "Total Refunded", value: formatCurrency(totalRefunded) },
        { label: "Total Visits", value: String(totalVisits) },
      ],
      sections: [
        {
          title: "Transaction History",
          columns: ["Date", "Type", "Booking", "Method", "Amount"],
          rows: transactions.map((t) => [
            formatDateTime(t.created_at),
            t.transaction_type,
            bookings.find((b) => b.id === t.booking_id)?.booking_number ?? "",
            PAYMENT_METHOD_LABELS[t.payment_method],
            formatCurrency(netTransactionAmount(t)),
          ]),
        },
        {
          title: "Booking History",
          columns: ["Booking", "Room", "Check-in", "Check-out", "Total", "Paid", "Balance", "Status"],
          rows: bookings.map((b) => [
            b.booking_number,
            b.room?.room_number ?? "",
            formatDate(b.check_in),
            formatDate(b.check_out),
            formatCurrency(b.total_amount),
            formatCurrency(b.advance_paid),
            formatExact(bookingBalance(b)),
            b.booking_status,
          ]),
        },
      ],
      filename: `guest-statement-${guest.full_name.replace(/\s+/g, "-")}.pdf`,
    });
  };

  const ready = status === "ready";
  const phone = guest.phone?.trim();
  const edit = () => onEdit(guest);

  return (
    <DetailScreen open={!!guest} onClose={onClose} title="Guest" wide actions={<RoundButton label="Edit guest" icon={Pencil} onClick={edit} />}>
      <DetailColumns
        left={
          <>
            <DetailCard className="text-center">
              <span className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-brand-500 text-4xl font-bold text-white dark:bg-brand-400 dark:text-navy-900">
                {Array.from(guest.full_name.trim() || "Guest")[0].toUpperCase()}
              </span>
              <div>
                <p className="break-words text-2xl font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">{guest.full_name}</p>
                <p className="text-[15px] text-slate-500 dark:text-slate-400">
                  {[guest.nationality, `${guest.guest_count} ${guest.guest_count === 1 ? "guest" : "guests"}`].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className={cn("grid gap-2.5 text-left", phone && "grid-cols-2")}>
                {phone && (
                  <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={buttonVariants()}>
                    <Phone className="h-5 w-5" /> Call
                  </a>
                )}
                <ExportMenu label="Statement" block disabled={!ready} onCsv={exportStatementCsv} onExcel={exportStatementExcel} onPdf={exportStatementPdf} />
              </div>
            </DetailCard>

            {status === "failed" ? (
              <DetailCard>
                <LoadError message="Couldn't load this guest's bookings and payments." onRetry={() => setAttempt((n) => n + 1)} />
              </DetailCard>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <StatBox label="Total spent" value={ready ? formatCurrency(totalSpending) : "…"} />
                <StatBox
                  label="Balance due"
                  value={ready ? formatExact(outstanding) : "…"}
                  tone={!ready ? undefined : outstanding > 0 ? "due" : "paid"}
                  hint={ready && outstanding === 0 && unpaidLeft === 0 && totalVisits > 0 ? "Fully paid" : undefined}
                />
                <StatBox label="Visits" value={ready ? String(totalVisits) : "…"} />
                <StatBox label="Staying now" value={ready ? (current ? "Yes" : "No") : "…"} hint={ready ? current?.booking_number : undefined} />
                {ready && unpaidLeft > 0 && <StatBox label="Unpaid after check-out" value={formatExact(unpaidLeft)} tone="due" />}
                {ready && totalRefunded > 0 && <StatBox label="Given back" value={formatCurrency(totalRefunded)} />}
              </div>
            )}
          </>
        }
        right={
          <>
            <DetailCard title="Contact">
              <div className="space-y-4">
                <ContactRow icon={Phone} label="Phone" value={phone} onAdd={edit} />
                <ContactRow icon={Globe} label="Nationality" value={guest.nationality} onAdd={edit} />
                <ContactRow icon={IdCard} label="Passport or ID" value={guest.passport_number} onAdd={edit} />
                <DoorPassword value={guest.door_password} onAdd={edit} />
                <ContactRow
                  icon={ImageIcon}
                  label="ID photo"
                  value={guest.id_document_path && "Photo saved"}
                  onAdd={edit}
                  trailing={
                    idPhotoUrl && (
                      <a href={idPhotoUrl} target="_blank" rel="noreferrer" aria-label="Open ID photo" className="shrink-0">
                        <img src={idPhotoUrl} alt="Guest ID" className="h-14 w-14 rounded-xl object-cover ring-1 ring-slate-200 hover:opacity-90 dark:ring-slate-700" />
                      </a>
                    )
                  }
                />
              </div>
            </DetailCard>

            {guest.notes && (
              <DetailCard title="Notes">
                <p className="whitespace-pre-line break-words text-[15px] text-slate-700 dark:text-slate-300">{guest.notes}</p>
              </DetailCard>
            )}

            {status === "loading" ? (
              <DetailCard title="Bookings">
                <PageLoader rows={3} />
              </DetailCard>
            ) : ready ? (
              <>
                <DetailCard title="Bookings">
                  {bookings.length === 0 ? (
                    <p className="text-[15px] text-slate-500 dark:text-slate-400">No bookings yet.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                      {bookings.map((b) => (
                        <li key={b.id} className="space-y-2.5 py-3.5 first:pt-0 last:pb-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="break-words text-[15px] font-bold text-slate-900 dark:text-slate-100">
                                {b.booking_number} · Room {b.room?.room_number}
                              </p>
                              <p className="text-sm text-slate-500 dark:text-slate-400">
                                {formatDate(b.check_in)} to {formatDate(b.check_out)} · {nightsText(b.nights)}
                              </p>
                            </div>
                            <Badge tone={bookingStatusTone(b.booking_status)}>{BOOKING_STATUS_LABELS[b.booking_status] ?? b.booking_status}</Badge>
                          </div>
                          <div className="flex gap-2">
                            <Link to={`/bookings?highlight=${b.id}`} className={buttonVariants({ size: "sm", variant: "soft" })}>
                              Open booking
                            </Link>
                            <Button size="sm" variant="outline" onClick={() => onInvoice({ ...b, guest } as BookingWithRelations)}>
                              <Receipt className="h-4 w-4" /> Invoice
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </DetailCard>

                <DetailCard title="Payments">
                  {payments.length === 0 ? (
                    <p className="text-[15px] text-slate-500 dark:text-slate-400">No payments recorded yet.</p>
                  ) : (
                    <ul className="space-y-3">
                      {payments.map((t) => (
                        <PaymentRow key={t.id} transaction={t} title={`${t.transaction_type} · ${PAYMENT_METHOD_LABELS[t.payment_method]}`} />
                      ))}
                    </ul>
                  )}
                </DetailCard>

                {refunds.length > 0 && (
                  <DetailCard title="Refunds">
                    <ul className="space-y-3">
                      {refunds.map((t) => (
                        <PaymentRow key={t.id} transaction={t} title={PAYMENT_METHOD_LABELS[t.payment_method]} refund />
                      ))}
                    </ul>
                  </DetailCard>
                )}
              </>
            ) : null}
          </>
        }
      />
    </DetailScreen>
  );
}

function PaymentRow({ transaction: t, title, refund }: { transaction: Transaction; title: string; refund?: boolean }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[15px] font-bold capitalize text-slate-900 dark:text-slate-100">{title}</p>
        <p className="text-sm text-slate-500 dark:text-slate-400">{formatDateTime(t.created_at)}</p>
      </div>
      <p className={cn("shrink-0 text-[15px] font-bold", refund ? "text-rose-600 dark:text-rose-400" : "text-slate-900 dark:text-slate-100")}>
        {refund && "−"}
        {formatCurrency(t.amount)}
      </p>
    </li>
  );
}

/** One line of the Contact card. Without a value it offers to add one. */
function ContactRow({
  icon: Icon,
  label,
  value,
  trailing,
  onAdd,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value?: string | null;
  trailing?: React.ReactNode;
  onAdd: () => void;
}) {
  return (
    <div className="flex items-center gap-3.5">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:text-brand-400">
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
        <p className={cn("break-words text-[15px]", value ? "font-bold text-slate-900 dark:text-slate-100" : "text-slate-500 dark:text-slate-400")}>{value || "Not given"}</p>
      </div>
      {value ? (
        trailing
      ) : (
        <Button size="sm" variant="soft" className="shrink-0" aria-label={`Add ${label}`} onClick={onAdd}>
          <Plus className="h-4 w-4" /> Add
        </Button>
      )}
    </div>
  );
}

function GuestEditDialog({
  guest,
  open,
  onClose,
  onSaved,
}: {
  guest: Guest | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GuestFormValues>({
    resolver: zodResolver(guestFormSchema),
    defaultValues: { full_name: "", phone: "", nationality: "", passport_number: "", guest_count: 1, door_password: "", notes: "" },
  });

  const [idPhotoUrl, setIdPhotoUrl] = React.useState<string | null>(null);
  const [idPhotoUploading, setIdPhotoUploading] = React.useState(false);
  const idFileInputRef = React.useRef<HTMLInputElement>(null);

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

  React.useEffect(() => {
    if (open && guest) {
      reset({
        full_name: guest.full_name,
        phone: guest.phone ?? "",
        nationality: guest.nationality ?? "",
        passport_number: guest.passport_number ?? "",
        guest_count: guest.guest_count,
        door_password: guest.door_password ?? "",
        notes: guest.notes ?? "",
      });
      loadIdPhoto(guest.id_document_path);
    }
  }, [open, guest, reset, loadIdPhoto]);

  const handleIdPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !guest) return;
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
    const { error: updateError } = await supabase.from("guests").update({ id_document_path: path }).eq("id", guest.id);
    setIdPhotoUploading(false);
    if (updateError) {
      toast.error(updateError.message);
      return;
    }
    loadIdPhoto(path);
    onSaved();
    toast.success("Guest ID photo updated");
  };

  const onSubmit = async (values: GuestFormValues) => {
    if (!guest) return;
    const { error } = await supabase
      .from("guests")
      .update({
        full_name: values.full_name,
        phone: values.phone || null,
        nationality: values.nationality || null,
        passport_number: values.passport_number || null,
        guest_count: values.guest_count,
        door_password: values.door_password || null,
        notes: values.notes || null,
      })
      .eq("id", guest.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Guest updated");
    onSaved();
    onClose();
  };

  if (!guest) return null;

  return (
    <Dialog open={open} onClose={onClose} title={`Edit ${guest.full_name}`} className="max-w-lg">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div>
          <Label>Full Name</Label>
          <Input {...register("full_name")} error={errors.full_name?.message} />
          <FieldError message={errors.full_name?.message} />
        </div>

        <div>
          <Label>Phone</Label>
          <Input {...register("phone")} placeholder="98XXXXXXXX" error={errors.phone?.message} />
          <FieldError message={errors.phone?.message} />
        </div>

        <div>
          <Label>How many people</Label>
          <Input type="number" min={1} {...register("guest_count", { valueAsNumber: true })} error={errors.guest_count?.message} />
          <FieldError message={errors.guest_count?.message} />
        </div>

        <MoreSection title="ID, photo and nationality" hint={[guest.nationality, guest.passport_number].filter(Boolean).join(" · ") || "Optional"} icon={IdCard}>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Nationality</Label>
                <Input {...register("nationality")} error={errors.nationality?.message} />
                <FieldError message={errors.nationality?.message} />
              </div>
              <div>
                <Label>Passport / ID No.</Label>
                <Input {...register("passport_number")} error={errors.passport_number?.message} />
                <FieldError message={errors.passport_number?.message} />
              </div>
            </div>
            <div>
              <Label className="flex items-center gap-1">
                <IdCard className="h-3.5 w-3.5" /> Guest ID
              </Label>
              <input ref={idFileInputRef} type="file" accept="image/*" className="hidden" onChange={handleIdPhotoChange} />
              {idPhotoUrl ? (
                <div className="flex items-center gap-3">
                  <a href={idPhotoUrl} target="_blank" rel="noreferrer">
                    <img src={idPhotoUrl} alt="Guest ID" className="h-20 w-20 rounded-lg object-cover ring-1 ring-slate-200 hover:opacity-90 dark:ring-slate-700" />
                  </a>
                  <button
                    type="button"
                    onClick={() => idFileInputRef.current?.click()}
                    disabled={idPhotoUploading}
                    className="text-sm font-medium text-brand-600 hover:text-brand-700 disabled:opacity-50 dark:text-brand-400 dark:hover:text-brand-300"
                  >
                    {idPhotoUploading ? "Uploading…" : "Replace photo"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => idFileInputRef.current?.click()}
                  disabled={idPhotoUploading}
                  className="flex h-20 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-brand-200 bg-brand-50/40 text-brand-600 hover:border-brand-300 hover:bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-400 dark:hover:border-brand-500/50 dark:hover:bg-brand-500/15"
                >
                  {idPhotoUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                  <span className="text-sm font-medium">{idPhotoUploading ? "Uploading…" : "Add guest ID photo"}</span>
                </button>
              )}
            </div>
          </div>
        </MoreSection>

        <MoreSection title="Door password and notes" hint={guest.door_password || guest.notes ? "Saved" : "Optional"} icon={FileText}>
          <div className="space-y-4">
            <div>
              <Label className="flex items-center gap-1">
                <KeyRound className="h-3.5 w-3.5" /> Door Password
              </Label>
              <Input {...register("door_password")} placeholder="e.g. 4821#" autoComplete="off" error={errors.door_password?.message} />
              <FieldError message={errors.door_password?.message} />
            </div>

            <div>
              <Label>Notes</Label>
              <Textarea {...register("notes")} rows={3} error={errors.notes?.message} />
              <FieldError message={errors.notes?.message} />
            </div>
          </div>
        </MoreSection>

        {(errors.nationality || errors.passport_number || errors.door_password || errors.notes) && (
          <FieldError message="Something in the closed parts above needs fixing. Open them to see it." />
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting}>
            Save Changes
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// Door password on the guest profile: hidden as dots until staff press the
// eye button, so it isn't readable by anyone glancing at the screen.
function DoorPassword({ value, onAdd }: { value: string | null; onAdd: () => void }) {
  const [shown, setShown] = React.useState(false);

  React.useEffect(() => setShown(false), [value]);

  const copy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Door password copied");
    } catch {
      toast.error("Couldn't copy. Press the eye button and copy it by hand.");
    }
  };

  return (
    <ContactRow
      icon={KeyRound}
      label="Door password"
      value={value && (shown ? value : "•".repeat(Math.min(value.length, 8)))}
      onAdd={onAdd}
      trailing={
        <div className="flex shrink-0 gap-1">
          {[
            { label: shown ? "Hide password" : "Show password", icon: shown ? EyeOff : Eye, onClick: () => setShown((s) => !s) },
            { label: "Copy password", icon: Copy, onClick: copy },
          ].map(({ label, icon: Icon, onClick }) => (
            <button
              key={label}
              type="button"
              title={label}
              aria-label={label}
              onClick={onClick}
              className="flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <Icon className="h-5 w-5" />
            </button>
          ))}
        </div>
      }
    />
  );
}

function StatBox({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "due" | "paid" }) {
  return (
    <div className="min-w-0 rounded-3xl border border-transparent bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
      <p
        className={cn(
          "break-words text-xl font-extrabold tracking-[-0.03em]",
          tone === "due" ? "text-red-600 dark:text-red-400" : tone === "paid" ? "text-green-700 dark:text-green-400" : "text-slate-900 dark:text-slate-100"
        )}
      >
        {value}
      </p>
      {hint && <p className="text-[13px] text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}
