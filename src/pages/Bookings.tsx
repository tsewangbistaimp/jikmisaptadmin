import * as React from "react";
import { useNavigate, Link } from "react-router-dom";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Search, PlusCircle, Eye, Pencil, LogIn, LogOut, Trash2, Receipt, Download, ArrowUpDown, Wallet, Undo2, X, Ban, MoreHorizontal, Share2, Globe } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { IconButton } from "@/components/ui/icon-button";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { formatDate, formatExact, todayISO, cn } from "@/lib/utils";
import { amountToCollect, bookingBalance, isCalledOff, isLive, isRequest } from "@/lib/money";
import { canCheckIn } from "@/lib/stays";
import { fetchAll } from "@/lib/fetch-all";
import { useLinkedBooking } from "@/hooks/useLinkedBooking";
import { bookingStatusTone } from "@/lib/badge-tones";
import { BOOKING_STATUS_LABELS } from "@/lib/constants";
import type { BookingWithRelations } from "@/lib/database.types";
import {
  BookingDetailDialog,
  EditBookingDialog,
  CheckoutDialog,
  CancelBookingDialog,
  DeleteBookingDialog,
  InvoiceDialog,
  RecordPaymentDialog,
  RefundDialog,
} from "@/components/bookings/BookingDialogs";
import { CheckInDialog } from "@/components/bookings/CheckInDialog";
import { PaymentReminderDialog, canShareMessage } from "@/components/bookings/PaymentReminderDialog";

const PAGE_SIZE = 10;

type SortKey = "created_at" | "check_in" | "check_out" | "total_amount";

export default function Bookings() {
  const navigate = useNavigate();
  const [bookings, setBookings] = React.useState<BookingWithRelations[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [sortKey, setSortKey] = React.useState<SortKey>("created_at");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("desc");
  const [page, setPage] = React.useState(1);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());

  const [viewing, setViewing] = React.useState<BookingWithRelations | null>(null);
  const [editing, setEditing] = React.useState<BookingWithRelations | null>(null);
  const [checkingIn, setCheckingIn] = React.useState<BookingWithRelations | null>(null);
  const [checkingOut, setCheckingOut] = React.useState<BookingWithRelations | null>(null);
  const [cancelling, setCancelling] = React.useState<BookingWithRelations | null>(null);
  const [deleting, setDeleting] = React.useState<BookingWithRelations | null>(null);
  const [invoicing, setInvoicing] = React.useState<BookingWithRelations | null>(null);
  const [paying, setPaying] = React.useState<BookingWithRelations | null>(null);
  const [refunding, setRefunding] = React.useState<BookingWithRelations | null>(null);
  const [reminding, setReminding] = React.useState<BookingWithRelations | null>(null);

  // Start with the latest bookings only (faster to open); "Load more" adds older ones.
  const PAGE_FETCH = 150;
  const [fetchLimit, setFetchLimit] = React.useState(PAGE_FETCH);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const hasLoadedOnce = React.useRef(false);

  const load = React.useCallback(async () => {
    // Full-page loader only the first time; later reloads (after an edit,
    // payment, etc.) refresh quietly without blanking the list.
    if (!hasLoadedOnce.current) setLoading(true);
    try {
      const rows = await fetchAll<BookingWithRelations>(
        (from, to) =>
          supabase
            .from("bookings")
            .select("*, guest:guests(*), room:rooms(*)")
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to),
        { max: fetchLimit }
      );
      setBookings(rows);
      // Keep the open details in step with what was just saved.
      setViewing((open) => (open ? (rows.find((b) => b.id === open.id) ?? open) : open));
      setLoadError(false);
      hasLoadedOnce.current = true;
    } catch {
      if (hasLoadedOnce.current) toast.error("Couldn't refresh the bookings. The list may be out of date.");
      else setLoadError(true);
    }
    setLoading(false);
    setLoadingMore(false);
  }, [fetchLimit]);

  React.useEffect(() => {
    load();
  }, [load]);

  useLinkedBooking(setViewing);

  const filtered = React.useMemo(() => {
    let rows = bookings;
    if (statusFilter !== "all") rows = rows.filter((b) => b.booking_status === statusFilter);
    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (b) =>
          b.booking_number.toLowerCase().includes(q) ||
          b.guest?.full_name?.toLowerCase().includes(q) ||
          b.guest?.phone?.toLowerCase().includes(q) ||
          b.room?.room_number?.toLowerCase().includes(q)
      );
    }
    rows = [...rows].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortDir === "asc" ? cmp : -cmp;
    });
    return rows;
  }, [bookings, query, statusFilter, sortKey, sortDir]);

  const today = todayISO();
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  React.useEffect(() => setPage(1), [query, statusFilter]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const downloadCsv = (rowsSource: BookingWithRelations[], filenamePrefix: string) => {
    const header = ["Booking ID", "Guest", "Phone", "Room", "Check-in", "Check-out", "Total", "Paid", "Balance", "Status"];
    const rows = rowsSource.map((b) => [
      b.booking_number,
      b.guest?.full_name ?? "",
      b.guest?.phone ?? "",
      b.room?.room_number ?? "",
      b.check_in,
      b.check_out,
      b.total_amount,
      b.advance_paid,
      bookingBalance(b),
      b.booking_status,
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filenamePrefix}-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => downloadCsv(filtered, "bookings");
  const exportSelectedCsv = () => {
    const rows = bookings.filter((b) => selectedIds.has(b.id));
    downloadCsv(rows, "bookings-selected");
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allOnPageSelected = paginated.length > 0 && paginated.every((b) => selectedIds.has(b.id));

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        paginated.forEach((b) => next.delete(b.id));
      } else {
        paginated.forEach((b) => next.add(b.id));
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  // Every action that used to be a row icon, now grouped in one "More" menu
  // with clear labels. A website request that is not confirmed yet is
  // rejected on its own page, not cancelled here.
  const menuItems = (b: BookingWithRelations): MenuItem[] => {
    const live = isLive(b);
    return [
      ...(isRequest(b)
        ? [{ label: "Review or reject", icon: Globe, onClick: () => navigate(`/online-bookings?highlight=${b.id}`) }]
        : []),
      { label: "Edit booking", icon: Pencil, onClick: () => setEditing(b) },
      ...(live ? [{ label: "Check out", icon: LogOut, onClick: () => setCheckingOut(b) }] : []),
      ...(amountToCollect(b) > 0 ? [{ label: "Record payment", icon: Wallet, onClick: () => setPaying(b) }] : []),
      { label: "Invoice", icon: Receipt, onClick: () => setInvoicing(b) },
      ...(b.advance_paid > 0 ? [{ label: "Refund", icon: Undo2, onClick: () => setRefunding(b) }] : []),
      ...(live ? [{ label: "Cancel booking", icon: Ban, onClick: () => setCancelling(b), destructive: true }] : []),
      { label: "Delete", icon: Trash2, onClick: () => setDeleting(b), destructive: true },
    ];
  };

  /** After a lost connection: look at the payments before doing anything else. */
  const openHistory = (b: BookingWithRelations) => {
    setCheckingOut(null);
    setPaying(null);
    setRefunding(null);
    setViewing(b);
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Bookings</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{filtered.length} bookings</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="h-4 w-4" /> Export CSV
          </Button>
          <Link to="/bookings/new">
            <Button size="sm">
              <PlusCircle className="h-4 w-4" /> New Booking
            </Button>
          </Link>
        </div>
      </div>

      <Card className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center xl:flex-nowrap">
          <div className="relative flex-1 sm:min-w-full xl:min-w-0">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search guest, phone, booking ID or room…"
              className="pl-9"
            />
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sm:w-48">
            <option value="all">All statuses</option>
            {Object.entries(BOOKING_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <div className="flex gap-2">
            <Select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className="sm:w-44" aria-label="Sort by">
              <option value="created_at">Sort: Newest</option>
              <option value="check_in">Sort: Check-in date</option>
              <option value="check_out">Sort: Check-out date</option>
              <option value="total_amount">Sort: Amount</option>
            </Select>
            <Button
              variant="outline"
              size="sm"
              className="h-14 md:h-12"
              onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
              title={sortDir === "asc" ? "Ascending" : "Descending"}
              aria-label="Toggle sort direction"
            >
              <ArrowUpDown className="h-4 w-4" /> {sortDir === "asc" ? "Low → High" : "High → Low"}
            </Button>
          </div>
        </div>
      </Card>

      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-transparent bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-900">
          <span className="font-semibold text-slate-900 dark:text-slate-100">{selectedIds.size} selected</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={exportSelectedCsv}>
              <Download className="h-3.5 w-3.5" /> Export Selected
            </Button>
            <Button size="sm" variant="ghost" onClick={clearSelection}>
              <X className="h-3.5 w-3.5" /> Clear
            </Button>
          </div>
        </div>
      )}

      <Card className="overflow-hidden">
        {loading ? (
          <PageLoader />
        ) : loadError ? (
          <LoadError message="Couldn't load the bookings." onRetry={load} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No bookings found"
            description="Try adjusting your search or filters, or create a new booking."
            action={
              <Link to="/bookings/new">
                <Button size="sm">
                  <PlusCircle className="h-4 w-4" /> New Booking
                </Button>
              </Link>
            }
          />
        ) : (
          <>
            {/* Desktop / tablet: a short, easy-to-scan table. Less-used actions live in the "More" menu. */}
            <div className="hidden md:block">
              <Table>
                <THead>
                  <TR>
                    <TH className="w-10">
                      <input
                        type="checkbox"
                        checked={allOnPageSelected}
                        onChange={toggleSelectPage}
                        aria-label="Select all bookings on this page"
                        className="h-4 w-4 rounded border-slate-300 text-brand-600 dark:text-brand-400 focus:ring-brand-400 dark:border-slate-600 dark:bg-slate-800"
                      />
                    </TH>
                    <TH>Guest</TH>
                    <TH>Room</TH>
                    <TH>Stay</TH>
                    <TH>Payment</TH>
                    <TH>Status</TH>
                    <TH className="text-right">Actions</TH>
                  </TR>
                </THead>
                <TBody>
                  {paginated.map((b) => (
                    <TR key={b.id} className={selectedIds.has(b.id) ? "bg-brand-50/60" : undefined}>
                      <TD>
                        <input
                          type="checkbox"
                          checked={selectedIds.has(b.id)}
                          onChange={() => toggleSelectOne(b.id)}
                          aria-label={`Select booking ${b.booking_number}`}
                          className="h-4 w-4 rounded border-slate-300 text-brand-600 dark:text-brand-400 focus:ring-brand-400 dark:border-slate-600 dark:bg-slate-800"
                        />
                      </TD>
                      <TD>
                        <p className="font-medium text-slate-900 dark:text-slate-100">{b.guest?.full_name}</p>
                        <p className="text-xs text-slate-400 dark:text-slate-500">
                          {b.booking_number}
                          {b.guest?.phone ? ` · ${b.guest.phone}` : ""}
                        </p>
                      </TD>
                      <TD>{b.room?.room_number}</TD>
                      <TD>
                        <p className="text-slate-800 dark:text-slate-200">{formatDate(b.check_in)}</p>
                        <p className="text-xs text-slate-400 dark:text-slate-500">to {formatDate(b.check_out)}</p>
                      </TD>
                      <TD>
                        <PaymentSummary b={b} />
                      </TD>
                      <TD>
                        <Badge tone={bookingStatusTone(b.booking_status)} className="w-fit capitalize">
                          {b.booking_status.replace("_", " ")}
                        </Badge>
                        {canCheckIn(b, today) && (
                          <Button size="sm" className="mt-2 flex" onClick={() => setCheckingIn(b)}>
                            <LogIn className="h-4 w-4" /> Check in
                          </Button>
                        )}
                      </TD>
                      <TD>
                        <div className="flex items-center justify-end gap-1">
                          <IconButton title="View details" onClick={() => setViewing(b)}>
                            <Eye className="h-4 w-4" />
                          </IconButton>
                          {canShareMessage(b) && (
                            <IconButton title="Share message with guest" onClick={() => setReminding(b)}>
                              <Share2 className="h-4 w-4" />
                            </IconButton>
                          )}
                          <RowMenu items={menuItems(b)} />
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            {/* Mobile: one simple card per booking */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 md:hidden">
              {paginated.map((b) => (
                <div key={b.id} className={cn("space-y-3 p-4", selectedIds.has(b.id) && "bg-brand-50/60")}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(b.id)}
                        onChange={() => toggleSelectOne(b.id)}
                        aria-label={`Select booking ${b.booking_number}`}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-brand-600 dark:text-brand-400 focus:ring-brand-400 dark:border-slate-600 dark:bg-slate-800"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">{b.guest?.full_name}</p>
                        <p className="text-xs text-slate-400 dark:text-slate-500">
                          {b.booking_number}
                          {b.guest?.phone ? ` · ${b.guest.phone}` : ""}
                        </p>
                      </div>
                    </div>
                    <Badge tone={bookingStatusTone(b.booking_status)} className="w-fit shrink-0 capitalize">
                      {b.booking_status.replace("_", " ")}
                    </Badge>
                  </div>

                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Room {b.room?.room_number ?? "—"} · {formatDate(b.check_in)} → {formatDate(b.check_out)}
                  </p>

                  <PaymentSummary b={b} />

                  {canCheckIn(b, today) && (
                    <Button size="sm" className="w-full" onClick={() => setCheckingIn(b)}>
                      <LogIn className="h-4 w-4" /> Check in
                    </Button>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <Button size="sm" variant="outline" className="flex-1" onClick={() => setViewing(b)}>
                      <Eye className="h-4 w-4" /> View
                    </Button>
                    {canShareMessage(b) && (
                      <Button size="sm" variant="outline" className="flex-1" onClick={() => setReminding(b)}>
                        <Share2 className="h-4 w-4" /> Message
                      </Button>
                    )}
                    <RowMenu items={menuItems(b)} />
                  </div>
                </div>
              ))}
            </div>

            {bookings.length >= fetchLimit && (
              <div className="flex flex-col items-center gap-1 border-t border-slate-100 px-4 py-3 text-center dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Showing the latest {bookings.length} bookings. Older bookings (including in search) appear after loading more.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  loading={loadingMore}
                  onClick={() => {
                    setLoadingMore(true);
                    setFetchLimit((n) => n + PAGE_FETCH);
                  }}
                >
                  Load more bookings
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 px-4 py-3 text-sm text-slate-500 dark:text-slate-400">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      <BookingDetailDialog
        booking={viewing}
        onClose={() => setViewing(null)}
        onRecordPayment={(b) => {
          setViewing(null);
          setPaying(b);
        }}
        onRecordRefund={(b) => {
          setViewing(null);
          setRefunding(b);
        }}
        onCheckIn={(b) => {
          setViewing(null);
          setCheckingIn(b);
        }}
      />
      <EditBookingDialog booking={editing} onClose={() => setEditing(null)} onSaved={load} />
      <CheckInDialog booking={checkingIn} onClose={() => setCheckingIn(null)} onDone={load} />
      <CheckoutDialog booking={checkingOut} onClose={() => setCheckingOut(null)} onDone={load} onOpenHistory={openHistory} />
      <CancelBookingDialog
        booking={cancelling}
        onClose={() => setCancelling(null)}
        onDone={load}
        onRecordRefund={(b) => {
          setCancelling(null);
          setRefunding(b);
        }}
      />
      <DeleteBookingDialog booking={deleting} onClose={() => setDeleting(null)} onDeleted={load} />
      <InvoiceDialog booking={invoicing} onClose={() => setInvoicing(null)} />
      <RecordPaymentDialog booking={paying} onClose={() => setPaying(null)} onDone={load} onOpenHistory={openHistory} />
      <RefundDialog booking={refunding} onClose={() => setRefunding(null)} onDone={load} onOpenHistory={openHistory} />
      <PaymentReminderDialog booking={reminding} onClose={() => setReminding(null)} />
    </div>
  );
}

function PaymentSummary({ b }: { b: BookingWithRelations }) {
  const due = bookingBalance(b);
  const kept = Number(b.advance_paid);
  if (isCalledOff(b))
    return (
      <div>
        <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">{kept > 0 ? `Kept ${formatExact(kept)}` : "Nothing owed"}</p>
        <p className="text-xs text-slate-400 dark:text-slate-500">No balance due</p>
      </div>
    );
  return (
    <div>
      {due > 0 ? (
        <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">Due {formatExact(due)}</p>
      ) : (
        <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">Paid in full</p>
      )}
      <p className="text-xs text-slate-400 dark:text-slate-500">
        Total {formatExact(b.total_amount)} · Paid {formatExact(b.advance_paid)}
      </p>
    </div>
  );
}

interface MenuItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  destructive?: boolean;
}

/** A "More" button whose menu is drawn on top of everything (portal), so it
 *  is never clipped by the table or card it sits in. */
function RowMenu({ items }: { items: MenuItem[] }) {
  const [pos, setPos] = React.useState<{ top: number; right: number; up: boolean } | null>(null);
  const btnRef = React.useRef<HTMLButtonElement>(null);

  const close = React.useCallback(() => setPos(null), []);

  React.useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos, close]);

  const toggle = () => {
    if (pos) return close();
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const menuHeight = items.length * 40 + 12;
    const up = r.bottom + menuHeight > window.innerHeight - 8;
    setPos({ top: up ? r.top - 4 : r.bottom + 4, right: Math.max(8, window.innerWidth - r.right), up });
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        title="More actions"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={!!pos}
        className="flex h-10 items-center justify-center gap-1 rounded-full px-3 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 md:h-8 md:w-8 md:px-0"
      >
        <MoreHorizontal className="h-4 w-4" />
        <span className="md:hidden">More</span>
      </button>
      {pos &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[90]" onClick={close} />
            <div
              role="menu"
              className="fixed z-[91] w-52 rounded-2xl border border-slate-100 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
              style={{ top: pos.up ? undefined : pos.top, bottom: pos.up ? window.innerHeight - pos.top : undefined, right: pos.right }}
            >
              {items.map(({ label, icon: Icon, onClick, destructive }) => (
                <button
                  key={label}
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    close();
                    onClick();
                  }}
                  className={cn(
                    "flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium transition-colors",
                    destructive
                      ? "text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                      : "text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                  )}
                >
                  <Icon className="h-4 w-4" /> {label}
                </button>
              ))}
            </div>
          </>,
          document.body
        )}
    </>
  );
}
