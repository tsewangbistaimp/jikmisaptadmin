import * as React from "react";
import { toast } from "sonner";
import { Search, CheckCircle2, XCircle, Pencil, ArrowUpDown, RotateCw, Wallet } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { FilterChips } from "@/components/ui/choice";
import { RowMenu } from "@/components/ui/row-menu";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { bookingStatusTone } from "@/lib/badge-tones";
import { BOOKING_STATUS_LABELS } from "@/lib/constants";
import { useLinkedBooking } from "@/hooks/useLinkedBooking";
import { useOnlineBookings, useNotificationLog } from "@/hooks/useOnlineBookings";
import { retryNotification } from "@/lib/notifications/NotificationService";
import type { BookingWithRelations, NotificationLog } from "@/lib/database.types";
import {
  OnlineBookingDetailDialog,
  ApproveBookingDialog,
  RejectBookingDialog,
  ModifyBookingStayDialog,
  PaymentReviewDialog,
  NotificationStatusBadge,
} from "@/components/bookings/OnlineBookingDialogs";

const PAGE_SIZE = 10;
type Tab = "pending_approval" | "payment_under_review" | "confirmed" | "rejected" | "all" | "notifications";
type SortKey = "created_at" | "check_in" | "total_amount";

const TABS: { value: Tab; label: string }[] = [
  { value: "pending_approval", label: "New" },
  { value: "payment_under_review", label: "Check payment" },
  { value: "confirmed", label: "Confirmed" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
  { value: "notifications", label: "Messages" },
];

export default function OnlineBookings() {
  const { bookings, loading, reload } = useOnlineBookings();
  const { notifications, loading: notificationsLoading, reload: reloadNotifications } = useNotificationLog();
  const [tab, setTab] = React.useState<Tab>("pending_approval");
  const [query, setQuery] = React.useState("");
  const [sortKey, setSortKey] = React.useState<SortKey>("created_at");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("desc");
  const [page, setPage] = React.useState(1);

  const [viewing, setViewing] = React.useState<BookingWithRelations | null>(null);
  const [approving, setApproving] = React.useState<BookingWithRelations | null>(null);
  const [rejecting, setRejecting] = React.useState<BookingWithRelations | null>(null);
  const [modifying, setModifying] = React.useState<BookingWithRelations | null>(null);
  const [reviewingPayment, setReviewingPayment] = React.useState<BookingWithRelations | null>(null);

  const pendingCount = bookings.filter((b) => b.booking_status === "pending_approval").length;

  // Opportunistic sweep — this project has no cron/scheduled-task
  // infrastructure, so a website booking that's sat unpaid in
  // pending_approval/payment_under_review past 24h only actually flips to
  // 'expired' the next time someone loads this page. See
  // expire_stale_payment_reviews() in the 20260803000000 migration.
  React.useEffect(() => {
    supabase.rpc("expire_stale_payment_reviews").then(({ data, error }) => {
      if (!error && typeof data === "number" && data > 0) reload();
    });
  }, [reload]);

  useLinkedBooking(setViewing);

  const filtered = React.useMemo(() => {
    if (tab === "notifications") return [];
    let rows = bookings;
    if (tab !== "all") rows = rows.filter((b) => b.booking_status === tab);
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
  }, [bookings, tab, query, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  React.useEffect(() => setPage(1), [tab, query]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const openFromDetail = (setter: (b: BookingWithRelations) => void) => (b: BookingWithRelations) => {
    setViewing(null);
    setter(b);
  };

  // The next step is a clear button; the rest is under "More".
  const actions = (b: BookingWithRelations) => (
    <>
      {b.booking_status === "pending_approval" && (
        <Button size="sm" onClick={() => setApproving(b)}>
          <CheckCircle2 className="h-4 w-4" /> Approve
        </Button>
      )}
      {b.booking_status === "payment_under_review" && (
        <Button size="sm" onClick={() => setReviewingPayment(b)}>
          <Wallet className="h-4 w-4" /> Check payment
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={() => setViewing(b)}>
        View
      </Button>
      {b.booking_status === "pending_approval" && (
        <RowMenu
          items={[
            { label: "Change room or dates", icon: Pencil, onClick: () => setModifying(b) },
            { label: "Reject", icon: XCircle, onClick: () => setRejecting(b), destructive: true },
          ]}
        />
      )}
    </>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">
            Online Bookings
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {pendingCount > 0 ? `${pendingCount} new ${pendingCount === 1 ? "request" : "requests"} from the website` : "Booking requests from the website"}
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <FilterChips
          label="Show requests"
          options={TABS.map((t) => {
            const count =
              t.value === "all"
                ? bookings.length
                : t.value === "notifications"
                  ? notifications.filter((n) => n.status === "failed").length
                  : bookings.filter((b) => b.booking_status === t.value).length;
            return { value: t.value, label: `${t.label} (${count})` };
          })}
          value={tab}
          onChange={setTab}
        />
        <div className="relative">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, phone, booking or room"
            aria-label="Search requests"
            className="pl-10"
          />
        </div>
      </div>

      {tab === "notifications" ? (
        <NotificationsPanel notifications={notifications} loading={notificationsLoading} bookings={bookings} onReload={reloadNotifications} />
      ) : (
      <Card className="overflow-hidden">
        {loading ? (
          <PageLoader />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No requests here"
            description={tab === "pending_approval" ? "No pending online booking requests right now." : "Nothing matches this view yet."}
          />
        ) : (
          <>
            <div className="hidden xl:block">
              <Table>
                <THead>
                  <TR>
                    <TH>Guest</TH>
                    <SortableTH label="Room and dates" onClick={() => toggleSort("check_in")} />
                    <SortableTH label="Total" onClick={() => toggleSort("total_amount")} />
                    <TH>Status</TH>
                    <TH className="text-right">Actions</TH>
                  </TR>
                </THead>
                <TBody>
                  {paginated.map((b) => (
                    <TR key={b.id}>
                      <TD>
                        <p className="font-medium text-slate-900 dark:text-slate-100">{b.guest?.full_name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {b.booking_number}
                          {b.guest?.phone ? ` · ${b.guest.phone}` : ""}
                        </p>
                      </TD>
                      <TD>
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          Room {b.room?.room_number ?? "—"} · {b.nights} {b.nights === 1 ? "night" : "nights"}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {formatDate(b.check_in)} to {formatDate(b.check_out)}
                        </p>
                      </TD>
                      <TD className="font-medium text-slate-800 dark:text-slate-200">{formatCurrency(b.total_amount)}</TD>
                      <TD>
                        <Badge tone={bookingStatusTone(b.booking_status)} className="w-fit">
                          {BOOKING_STATUS_LABELS[b.booking_status] ?? b.booking_status}
                        </Badge>
                      </TD>
                      <TD>
                        <div className="flex items-center justify-end gap-2">{actions(b)}</div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 xl:hidden">
              {paginated.map((b) => (
                <div key={b.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">{b.guest?.full_name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {b.booking_number}
                        {b.guest?.phone ? ` · ${b.guest.phone}` : ""}
                      </p>
                    </div>
                    <Badge tone={bookingStatusTone(b.booking_status)} className="w-fit shrink-0">
                      {BOOKING_STATUS_LABELS[b.booking_status] ?? b.booking_status}
                    </Badge>
                  </div>
                  <div className="flex items-end justify-between gap-3 text-sm text-slate-600 dark:text-slate-400">
                    <p>
                      Room {b.room?.room_number ?? "—"} · {b.nights} {b.nights === 1 ? "night" : "nights"}
                      <br />
                      {formatDate(b.check_in)} to {formatDate(b.check_out)}
                    </p>
                    <p className="shrink-0 font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(b.total_amount)}</p>
                  </div>
                  <div className="flex items-center gap-2 [&>button:first-child]:flex-1">{actions(b)}</div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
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
      )}

      <OnlineBookingDetailDialog
        booking={viewing}
        onClose={() => setViewing(null)}
        onApprove={openFromDetail(setApproving)}
        onReject={openFromDetail(setRejecting)}
        onModify={openFromDetail(setModifying)}
        onReviewPayment={openFromDetail(setReviewingPayment)}
      />
      <ApproveBookingDialog booking={approving} onClose={() => setApproving(null)} onDone={reload} />
      <RejectBookingDialog booking={rejecting} onClose={() => setRejecting(null)} onDone={reload} />
      <ModifyBookingStayDialog booking={modifying} onClose={() => setModifying(null)} onDone={reload} />
      <PaymentReviewDialog booking={reviewingPayment} onClose={() => setReviewingPayment(null)} onDone={reload} />
    </div>
  );
}

/** Cross-booking notification history — the "Admins should also be able to
 *  view complete notification history" requirement. Joins against the
 *  already-loaded bookings list (has guest/room relations) purely
 *  client-side to avoid a second round-trip query. */
function NotificationsPanel({
  notifications,
  loading,
  bookings,
  onReload,
}: {
  notifications: NotificationLog[];
  loading: boolean;
  bookings: BookingWithRelations[];
  onReload: () => void;
}) {
  const [retryingId, setRetryingId] = React.useState<string | null>(null);
  const bookingById = React.useMemo(() => new Map(bookings.map((b) => [b.id, b])), [bookings]);

  const handleRetry = async (row: NotificationLog) => {
    setRetryingId(row.id);
    const outcome = await retryNotification(row);
    setRetryingId(null);
    if (outcome.status === "sent") {
      toast.success("Notification delivered on retry.");
    } else {
      toast.warning(`Retry failed: ${outcome.failureReason ?? "delivery unsuccessful"}`);
    }
    onReload();
  };

  return (
    <Card className="overflow-hidden">
      {loading ? (
        <PageLoader />
      ) : notifications.length === 0 ? (
        <EmptyState title="No messages yet" description="Messages to guests show here after you approve or reject a booking." />
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {notifications.map((n) => {
            const booking = n.booking_id ? bookingById.get(n.booking_id) : undefined;
            return (
              <div key={n.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <NotificationStatusBadge status={n.status} />
                    <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      {booking?.booking_number ?? "—"}
                    </span>
                    <span className="text-xs capitalize text-slate-400 dark:text-slate-500">{n.channel}</span>
                  </div>
                  <p className="mt-1 truncate text-sm text-slate-500 dark:text-slate-400">
                    {booking?.guest?.full_name ?? "Guest"} · {n.recipient || "no contact on file"}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-slate-400 dark:text-slate-500">
                    {n.status === "sent" && n.sent_at ? `Sent ${formatDateTime(n.sent_at)}` : n.failure_reason ?? `Queued ${formatDateTime(n.created_at)}`}
                    {n.retry_count > 0 && ` · retried ${n.retry_count}×`}
                  </p>
                </div>
                {n.status === "failed" && (
                  <Button size="sm" variant="outline" onClick={() => handleRetry(n)} loading={retryingId === n.id} className="shrink-0">
                    <RotateCw className="h-3.5 w-3.5" /> Send again
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function SortableTH({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <TH>
      <button onClick={onClick} className="flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300">
        {label}
        <ArrowUpDown className="h-3 w-3" />
      </button>
    </TH>
  );
}
