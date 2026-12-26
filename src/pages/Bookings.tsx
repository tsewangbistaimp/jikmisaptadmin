import * as React from "react";
import { useNavigate, Link } from "react-router-dom";
import { toast } from "sonner";
import { PlusCircle, Pencil, LogIn, LogOut, Trash2, Receipt, Download, ArrowUpDown, Wallet, Undo2, X, Ban, Share2, Globe, ListFilter, ListChecks, Moon, Sun } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SearchField, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FilterChips } from "@/components/ui/choice";
import { RowMenu, type MenuItem } from "@/components/ui/row-menu";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { todayISO, cn } from "@/lib/utils";
import { amountToCollect, bookingBalance, isLive, isRequest } from "@/lib/money";
import { canCheckIn } from "@/lib/stays";
import { fetchAll } from "@/lib/fetch-all";
import { useTheme } from "@/hooks/useTheme";
import { useLinkedBooking } from "@/hooks/useLinkedBooking";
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
import { BookingCard, BookingCardGrid } from "@/components/bookings/BookingCard";
import { CheckInDialog } from "@/components/bookings/CheckInDialog";
import { PaymentReminderDialog, canShareMessage } from "@/components/bookings/PaymentReminderDialog";

const PAGE_SIZE = 10;

const STATUS_FILTERS = [{ value: "all", label: "All" }, ...Object.entries(BOOKING_STATUS_LABELS).map(([value, label]) => ({ value, label }))];

type SortKey = "created_at" | "check_in" | "check_out" | "total_amount";

export default function Bookings() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const [bookings, setBookings] = React.useState<BookingWithRelations[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [sortKey, setSortKey] = React.useState<SortKey>("created_at");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("desc");
  const [toolsOpen, setToolsOpen] = React.useState(false);
  const [selecting, setSelecting] = React.useState(false);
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

  // The one thing staff most likely need to do next, shown as a button.
  const nextStep = (b: BookingWithRelations): MenuItem | null => {
    if (isRequest(b)) return { label: "Review or reject", icon: Globe, onClick: () => navigate(`/online-bookings?highlight=${b.id}`) };
    if (canCheckIn(b, today)) return { label: "Check in", icon: LogIn, onClick: () => setCheckingIn(b) };
    if (b.booking_status === "checked_in" && b.check_out <= today) return { label: "Check out", icon: LogOut, onClick: () => setCheckingOut(b) };
    if (amountToCollect(b) > 0) return { label: "Record payment", icon: Wallet, onClick: () => setPaying(b) };
    return null;
  };

  // Every action that used to be a row icon, now grouped in one "More" menu
  // with clear labels. A website request that is not confirmed yet is
  // rejected on its own page, not cancelled here.
  const menuItems = (b: BookingWithRelations): MenuItem[] => {
    const live = isLive(b);
    const next = nextStep(b)?.label;
    return [
      ...(isRequest(b)
        ? [{ label: "Review or reject", icon: Globe, onClick: () => navigate(`/online-bookings?highlight=${b.id}`) }]
        : []),
      ...(canShareMessage(b) ? [{ label: "Message guest", icon: Share2, onClick: () => setReminding(b) }] : []),
      { label: "Edit booking", icon: Pencil, onClick: () => setEditing(b) },
      ...(live ? [{ label: "Check out", icon: LogOut, onClick: () => setCheckingOut(b) }] : []),
      ...(amountToCollect(b) > 0 ? [{ label: "Record payment", icon: Wallet, onClick: () => setPaying(b) }] : []),
      { label: "Invoice", icon: Receipt, onClick: () => setInvoicing(b) },
      ...(b.advance_paid > 0 ? [{ label: "Refund", icon: Undo2, onClick: () => setRefunding(b) }] : []),
      ...(live ? [{ label: "Cancel booking", icon: Ban, onClick: () => setCancelling(b), destructive: true }] : []),
      { label: "Delete", icon: Trash2, onClick: () => setDeleting(b), destructive: true },
    ].filter((item) => item.label !== next);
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
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-bold text-slate-900 dark:text-slate-100">Bookings</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{filtered.length} booking{filtered.length === 1 ? "" : "s"}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <RoundButton
            className="md:hidden"
            label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            icon={theme === "dark" ? Sun : Moon}
            onClick={toggleTheme}
          />
          <RoundButton label="Sort and download" icon={ListFilter} aria-expanded={toolsOpen} active={toolsOpen} onClick={() => setToolsOpen((v) => !v)} />
          <RoundButton
            label={selecting ? "Stop choosing" : "Choose bookings"}
            icon={ListChecks}
            aria-pressed={selecting}
            active={selecting}
            onClick={() => {
              if (selecting) clearSelection();
              setSelecting((v) => !v);
            }}
          />
        </div>
      </div>

      <div className="space-y-3">
        <SearchField value={query} onChange={setQuery} placeholder="Booking, guest, phone or room" label="Search bookings" />
        <FilterChips label="Show bookings" options={STATUS_FILTERS} value={statusFilter} onChange={setStatusFilter} />
        {toolsOpen && (
          <Card className="flex flex-wrap gap-2 p-4">
            <Select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className="sm:w-52" aria-label="Sort by">
              <option value="created_at">Sort by date booked</option>
              <option value="check_in">Sort by check-in</option>
              <option value="check_out">Sort by check-out</option>
              <option value="total_amount">Sort by amount</option>
            </Select>
            <Button variant="outline" size="sm" className="md:h-12" onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}>
              <ArrowUpDown className="h-4 w-4" />
              {sortKey === "total_amount" ? (sortDir === "asc" ? "Smallest first" : "Biggest first") : sortDir === "asc" ? "Oldest first" : "Newest first"}
            </Button>
            <Button variant="outline" size="sm" className="md:h-12" onClick={exportCsv}>
              <Download className="h-4 w-4" /> Download list
            </Button>
          </Card>
        )}
      </div>

      {selecting && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-transparent bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-900">
          <span className="font-semibold text-slate-900 dark:text-slate-100">{selectedIds.size} chosen</span>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={paginated.length === 0} onClick={toggleSelectPage}>
              <ListChecks className="h-3.5 w-3.5" /> {allOnPageSelected ? "Unselect this page" : "Choose this page"}
            </Button>
            <Button size="sm" variant="outline" disabled={selectedIds.size === 0} onClick={exportSelectedCsv}>
              <Download className="h-3.5 w-3.5" /> Download chosen
            </Button>
            <Button size="sm" variant="ghost" disabled={selectedIds.size === 0} onClick={clearSelection}>
              <X className="h-3.5 w-3.5" /> Clear
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <Card>
          <PageLoader />
        </Card>
      ) : loadError ? (
        <Card>
          <LoadError message="Couldn't load the bookings." onRetry={load} />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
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
        </Card>
      ) : (
        <>
          <BookingCardGrid>
            {paginated.map((b) => (
              <BookingCard
                key={b.id}
                booking={b}
                onOpen={() => setViewing(b)}
                select={selecting ? { checked: selectedIds.has(b.id), onChange: () => toggleSelectOne(b.id) } : undefined}
              >
                <NextStepButton step={nextStep(b)} className="min-w-0 flex-1" />
                <Button size="sm" variant="outline" className={nextStep(b) ? "max-[359px]:hidden" : "flex-1"} onClick={() => setViewing(b)}>
                  View
                </Button>
                <RowMenu items={menuItems(b)} />
              </BookingCard>
            ))}
          </BookingCardGrid>

          {bookings.length >= fetchLimit && (
            <div className="flex flex-col items-center gap-1 px-4 py-3 text-center">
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

          <div className="flex items-center justify-between px-1 text-sm text-slate-500 dark:text-slate-400">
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

function NextStepButton({ step, className }: { step: MenuItem | null; className?: string }) {
  if (!step) return null;
  const Icon = step.icon;
  return (
    <Button size="sm" variant="soft" className={className} onClick={step.onClick}>
      <Icon className="h-4 w-4" /> {step.label}
    </Button>
  );
}

function RoundButton({
  label,
  icon: Icon,
  active,
  className,
  ...props
}: { label: string; icon: React.ComponentType<{ className?: string }>; active?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "flex h-12 w-12 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400",
        active ? "bg-brand-500 text-white" : "bg-white text-slate-900 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700",
        className
      )}
      {...props}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}
