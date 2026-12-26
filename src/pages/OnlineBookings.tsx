import * as React from "react";
import { toast } from "sonner";
import { CheckCircle2, XCircle, Pencil, RotateCw, Wallet } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SearchField, Select } from "@/components/ui/input";
import { FilterChips } from "@/components/ui/choice";
import { RowMenu } from "@/components/ui/row-menu";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { formatDateTime } from "@/lib/utils";
import { useLinkedBooking } from "@/hooks/useLinkedBooking";
import { useOnlineBookings, useNotificationLog } from "@/hooks/useOnlineBookings";
import { retryNotification } from "@/lib/notifications/NotificationService";
import type { BookingWithRelations, NotificationLog } from "@/lib/database.types";
import { BookingCard, BookingCardGrid } from "@/components/bookings/BookingCard";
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
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-bold text-slate-900 dark:text-slate-100">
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
        {tab !== "notifications" && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <SearchField value={query} onChange={setQuery} placeholder="Booking, guest, phone or room" label="Search requests" className="flex-1" />
            <Select
              value={`${sortKey}:${sortDir}`}
              onChange={(e) => {
                const [key, dir] = e.target.value.split(":");
                setSortKey(key as SortKey);
                setSortDir(dir as "asc" | "desc");
              }}
              aria-label="Sort by"
              className="rounded-full sm:w-60"
            >
              <option value="created_at:desc">Newest requests first</option>
              <option value="created_at:asc">Oldest requests first</option>
              <option value="check_in:asc">Earliest check-in first</option>
              <option value="check_in:desc">Latest check-in first</option>
              <option value="total_amount:desc">Biggest total first</option>
              <option value="total_amount:asc">Smallest total first</option>
            </Select>
          </div>
        )}
      </div>

      {tab === "notifications" ? (
        <NotificationsPanel notifications={notifications} loading={notificationsLoading} bookings={bookings} onReload={reloadNotifications} />
      ) : loading ? (
        <Card>
          <PageLoader />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="No requests here"
            description={tab === "pending_approval" ? "No pending online booking requests right now." : "Nothing matches this view yet."}
          />
        </Card>
      ) : (
        <>
          <BookingCardGrid>
            {paginated.map((b) => (
              <BookingCard key={b.id} booking={b} onOpen={() => setViewing(b)}>
                <div className="flex w-full items-center gap-2 [&>button:first-child]:flex-1">{actions(b)}</div>
              </BookingCard>
            ))}
          </BookingCardGrid>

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
