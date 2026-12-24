import * as React from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  LogIn,
  LogOut,
  Users,
  DoorOpen,
  Wallet,
  ClipboardList,
  PlusCircle,
  UserPlus,
  Download,
  CalendarClock,
  Sparkles as SparklesIcon,
  CreditCard,
  Receipt,
  TrendingUp,
  PiggyBank,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { formatCurrency, relativeTime, todayISO, cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import {
  StatCard,
  BookingStatusDonut,
  ReservationsChart,
  OccupancyGauge,
  RevenueBarChart,
  MiniPercentDonut,
  IncomeVsExpenseChart,
  ExpenseTrendChart,
  ExpenseCategoryDonut,
} from "@/components/dashboard/DashboardWidgets";
import { MiniCalendar, type CalendarEvent } from "@/components/dashboard/MiniCalendar";
import { useChartExport, ChartToolbarButtons, ChartFullscreenDialog } from "@/components/ui/chart-card";
import { countByDay, countByWeek, countByMonth, sumByDay, sumByMonth, monthOverMonthChange, daysAgoISO } from "@/lib/dashboard-helpers";
import { amountToCollect, isCalledOff, isLive, isStay, LIVE_STATUSES, netIncome, netTransactionAmount, unpaidAfterCheckout } from "@/lib/money";
import { addMonthsISO, monthStartISO, nepalDayStart, nepalMonth } from "@/lib/nepal-time";
import { fetchAll } from "@/lib/fetch-all";
import type { Room } from "@/lib/database.types";

interface BookingRow {
  id: string;
  room_id: string;
  created_at: string;
  check_in: string;
  check_out: string;
  booking_status: string;
  total_amount: number;
  guest: { full_name: string } | null;
  room: { room_number: string } | null;
}

interface OwingRow {
  id: string;
  booking_status: string;
  remaining_balance: number;
}

interface TransactionRow {
  id: string;
  amount: number;
  created_at: string;
  transaction_type: string;
  booking: { booking_number: string } | null;
  guest: { full_name: string } | null;
}

interface ExpenseRow {
  id: string;
  amount: number;
  date: string;
  status: string;
  category: { name: string } | null;
}

type Granularity = "daily" | "weekly" | "monthly";

export default function Dashboard() {
  const { profile } = useAuth();
  const [loading, setLoading] = React.useState(true);
  const [rooms, setRooms] = React.useState<Room[]>([]);
  const [bookings, setBookings] = React.useState<BookingRow[]>([]);
  const [transactions, setTransactions] = React.useState<TransactionRow[]>([]);
  const [expenses, setExpenses] = React.useState<ExpenseRow[]>([]);
  const [statusCounts, setStatusCounts] = React.useState({ confirmed: 0, checked_in: 0, checked_out: 0, cancelled: 0 });
  const [totalBookingsAllTime, setTotalBookingsAllTime] = React.useState(0);
  const [pendingBalance, setPendingBalance] = React.useState(0);
  const [unpaidAfterStay, setUnpaidAfterStay] = React.useState(0);
  const [loadError, setLoadError] = React.useState(false);
  const [granularity, setGranularity] = React.useState<Granularity>("daily");
  const reservationsChart = useChartExport("reservations-analytics");
  const incomeVsExpenseChart = useChartExport("monthly-income-vs-expenses");

  // Only the very first load shows the full-page loader. Later refreshes (live
  // updates after a booking changes) happen quietly in the background so the
  // dashboard never blanks out and reloads from scratch.
  const hasLoadedOnce = React.useRef(false);
  const refreshTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = React.useCallback(async () => {
    const since = daysAgoISO(200);
    const sinceMoment = nepalDayStart(since);
    const countStatus = (status: string) =>
      supabase.from("bookings").select("id", { count: "exact", head: true }).eq("booking_status", status);

    try {
      // Every page is loaded: one request returns at most 1,000 rows, which
      // would make the totals too low without a warning.
      const [roomsRes, bookingRows, transactionRows, expenseRows, owingRows, ...counts] = await Promise.all([
        supabase.from("rooms").select("*"),
        fetchAll<BookingRow>((from, to) =>
          supabase
            .from("bookings")
            .select("id, room_id, created_at, check_in, check_out, booking_status, total_amount, guest:guests(full_name), room:rooms(room_number)")
            // Also bookings made long ago whose stay is recent or still to come.
            .or(`created_at.gte."${sinceMoment}",check_out.gte.${since}`)
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to)
        ),
        fetchAll<TransactionRow>((from, to) =>
          supabase
            .from("transactions")
            .select("id, amount, created_at, transaction_type, booking:bookings(booking_number), guest:guests(full_name)")
            .gte("created_at", sinceMoment)
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to)
        ),
        fetchAll<ExpenseRow>((from, to) =>
          supabase
            .from("expenses")
            .select("id, amount, date, status, category:expense_categories(name)")
            .gte("date", since)
            .order("date", { ascending: false })
            .order("id")
            .range(from, to)
        ),
        fetchAll<OwingRow>((from, to) =>
          supabase
            .from("bookings")
            .select("id, booking_status, remaining_balance")
            .gt("remaining_balance", 0)
            .in("booking_status", [...LIVE_STATUSES, "checked_out"])
            .order("id")
            .range(from, to)
        ),
        countStatus("confirmed"),
        countStatus("checked_in"),
        countStatus("checked_out"),
        countStatus("cancelled"),
        supabase.from("bookings").select("id", { count: "exact", head: true }),
      ]);
      if (roomsRes.error || counts.some((c) => c.error)) throw new Error("Couldn't load the dashboard");

      const [confirmed, checkedIn, checkedOut, cancelled, total] = counts.map((c) => c.count ?? 0);
      setRooms((roomsRes.data as Room[]) ?? []);
      setBookings(bookingRows);
      setTransactions(transactionRows);
      setExpenses(expenseRows);
      setStatusCounts({ confirmed, checked_in: checkedIn, checked_out: checkedOut, cancelled });
      setTotalBookingsAllTime(total);
      setPendingBalance(owingRows.reduce((s, b) => s + amountToCollect(b), 0));
      setUnpaidAfterStay(owingRows.reduce((s, b) => s + unpaidAfterCheckout(b), 0));
      setLoadError(false);
      hasLoadedOnce.current = true;
    } catch {
      // Keep the last complete numbers. With none yet, offer to try again.
      if (hasLoadedOnce.current) toast.error("Couldn't refresh the dashboard. The numbers shown may be out of date.");
      else setLoadError(true);
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  // Live refresh: as soon as any booking is created/edited/deleted anywhere
  // in the app (New Booking, Edit, Checkout, Delete...), refetch the
  // dashboard so stats stay current for anyone with it open — no manual
  // page reload needed.
  React.useEffect(() => {
    const channel = supabase
      .channel("dashboard-bookings-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => {
        // Wait for a burst of changes to settle, then refresh once.
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => load(), 600);
      })
      .subscribe();
    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      supabase.removeChannel(channel);
    };
  }, [load]);

  if (loading) return <PageLoader />;
  if (loadError)
    return (
      <LoadError
        message="Couldn't load the dashboard."
        onRetry={() => {
          setLoading(true);
          load();
        }}
      />
    );

  const today = todayISO();
  const yesterday = daysAgoISO(1);
  const activeBookings = bookings.filter((b) => !isCalledOff(b));
  // Real stays only: a website request that is not confirmed yet is not an arrival.
  const stays = bookings.filter(isStay);

  const checkInsToday = stays.filter((b) => b.check_in === today).length;
  const checkInsYesterday = stays.filter((b) => b.check_in === yesterday).length;
  const checkOutsToday = bookings.filter((b) => b.check_out === today && b.booking_status === "checked_in").length;
  const checkOutsYesterday = stays.filter((b) => b.check_out === yesterday).length;

  // Occupancy is calculated live from booking dates (a room is "occupied
  // today" if a confirmed/checked-in booking's date range covers today),
  // never from a stored room.status flag — that field can only mean
  // "available" / "cleaning" / "maintenance" now, all independent of dates.
  const occupiedTodayRoomIds = new Set(
    bookings.filter((b) => isLive(b) && b.check_in <= today && b.check_out > today).map((b) => b.room_id)
  );
  const underMaintenanceRooms = rooms.filter((r) => r.status === "maintenance").length;
  const occupiedRooms = rooms.filter((r) => occupiedTodayRoomIds.has(r.id)).length;
  const availableRooms = Math.max(rooms.length - occupiedRooms - underMaintenanceRooms, 0);

  const thisMonth = nepalMonth(today);
  const lastMonth = nepalMonth(addMonthsISO(monthStartISO(today), -1));

  const bookingsThisMonth = bookings.filter((b) => nepalMonth(b.created_at) === thisMonth).length;
  const bookingsLastMonth = bookings.filter((b) => nepalMonth(b.created_at) === lastMonth).length;

  const revenueThisMonth = netIncome(transactions.filter((t) => nepalMonth(t.created_at) === thisMonth));
  const revenueLastMonth = netIncome(transactions.filter((t) => nepalMonth(t.created_at) === lastMonth));

  // Financial Overview — Total Revenue - Total Expenses = Net Profit
  const expensesThisMonth = expenses.filter((e) => e.date.slice(0, 7) === thisMonth).reduce((s, e) => s + Number(e.amount), 0);
  const netProfitThisMonth = revenueThisMonth - expensesThisMonth;

  const incomeVsExpenseSeries = sumByMonth(transactions, (t) => t.created_at, netTransactionAmount, 6).map((d, i) => ({
    label: d.label,
    income: d.total,
    expenses: sumByMonth(expenses, (e) => e.date, (e) => Number(e.amount), 6)[i]?.total ?? 0,
  }));
  const expenseTrendSeries = sumByMonth(expenses, (e) => e.date, (e) => Number(e.amount), 6);

  const categoryTotals = new Map<string, number>();
  for (const e of expenses) {
    const name = e.category?.name ?? "Other Expenses";
    categoryTotals.set(name, (categoryTotals.get(name) ?? 0) + Number(e.amount));
  }
  const categoryBreakdown = Array.from(categoryTotals.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  const bookingsSpark = countByDay(activeBookings, (b) => b.created_at, 14);
  const checkInSpark = countByDay(stays, (b) => b.check_in, 14);
  const checkOutSpark = countByDay(stays, (b) => b.check_out, 14);
  const revenueSpark = sumByDay(transactions, (t) => t.created_at, netTransactionAmount, 14).map((d) => ({ label: d.label, count: d.total }));

  const donutData = [
    { name: "Confirmed", value: statusCounts.confirmed },
    { name: "Checked In", value: statusCounts.checked_in },
    { name: "Checked Out", value: statusCounts.checked_out },
    { name: "Cancelled", value: statusCounts.cancelled },
  ].filter((d) => d.value > 0);

  const reservationsSeries =
    granularity === "daily"
      ? countByDay(activeBookings, (b) => b.created_at, 14).map((d, i) => ({
          label: d.label,
          bookings: d.count,
          checkIns: countByDay(stays, (b) => b.check_in, 14)[i]?.count ?? 0,
        }))
      : granularity === "weekly"
      ? countByWeek(activeBookings, (b) => b.created_at, 8).map((d, i) => ({
          label: d.label,
          bookings: d.count,
          checkIns: countByWeek(stays, (b) => b.check_in, 8)[i]?.count ?? 0,
        }))
      : countByMonth(activeBookings, (b) => b.created_at, 6).map((d, i) => ({
          label: d.label,
          bookings: d.count,
          checkIns: countByMonth(stays, (b) => b.check_in, 6)[i]?.count ?? 0,
        }));

  const revenueThisMonthDays = Number(today.slice(8, 10));
  const revenueDaily = sumByDay(
    transactions.filter((t) => nepalMonth(t.created_at) === thisMonth),
    (t) => t.created_at,
    netTransactionAmount,
    revenueThisMonthDays
  );

  const arrivalsToday = stays.filter((b) => b.check_in === today);
  const departuresToday = bookings.filter((b) => b.check_out === today && b.booking_status === "checked_in");

  const checkInOutTotal = checkInsToday + checkOutsToday;
  const checkInPct = checkInOutTotal > 0 ? Math.round((checkInsToday / checkInOutTotal) * 100) : 0;
  const checkOutPct = 100 - checkInPct;
  const checkInDates = stays.map((b) => b.check_in);
  const checkOutDates = stays.map((b) => b.check_out);
  const calendarEvents: CalendarEvent[] = stays.flatMap((b) => [
    { date: b.check_in, type: "checkin" as const, guestName: b.guest?.full_name ?? "Guest", roomNumber: b.room?.room_number ?? "—" },
    { date: b.check_out, type: "checkout" as const, guestName: b.guest?.full_name ?? "Guest", roomNumber: b.room?.room_number ?? "—" },
  ]);

  const recentActivity = [
    ...bookings.slice(0, 6).map((b) => ({
      id: `b-${b.id}`,
      type: "booking" as const,
      title: `New booking · ${b.guest?.full_name ?? "Guest"}`,
      subtitle: `Room ${b.room?.room_number ?? "—"}`,
      time: b.created_at,
    })),
    ...transactions.slice(0, 6).map((t) => ({
      id: `t-${t.id}`,
      type: "payment" as const,
      title: `${t.transaction_type === "refund" ? "Refund recorded" : "Payment received"} · ${formatCurrency(netTransactionAmount(t))}`,
      subtitle: t.guest?.full_name ?? t.booking?.booking_number ?? "",
      time: t.created_at,
    })),
  ]
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Executive summary hero — a single, unmissable headline figure above
          the detailed stat grid, the way Stripe/Linear-style dashboards lead
          with "the one number that matters" before the supporting detail. */}
      <div className="relative overflow-hidden rounded-3xl border border-navy-800/10 bg-gradient-to-br from-navy-700 via-navy-600 to-navy-800 p-6 text-white shadow-xl dark:border-white/5 sm:p-8">
        <div className="pointer-events-none absolute -right-10 -top-16 h-56 w-56 rounded-full bg-gold-400/10" />
        <div className="pointer-events-none absolute -bottom-16 right-24 h-40 w-40 rounded-full bg-emerald-luxe-500/10" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-navy-200">Net Profit · This Month</p>
            <p className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">{formatCurrency(netProfitThisMonth)}</p>
            <p className="mt-2 text-sm text-navy-200">
              {formatCurrency(revenueThisMonth)} revenue (after refunds) − {formatCurrency(expensesThisMonth)} expenses
            </p>
          </div>
          <div className="flex gap-6 sm:gap-8">
            <div>
              <p className="text-xs uppercase tracking-wide text-navy-200">Occupancy</p>
              <p className="text-2xl font-semibold text-gold-300">{rooms.length > 0 ? Math.round((occupiedRooms / rooms.length) * 100) : 0}%</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-navy-200">Guests In-House</p>
              <p className="text-2xl font-semibold text-emerald-luxe-300">{statusCounts.checked_in}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard
          label="Total Bookings"
          value={totalBookingsAllTime}
          numeric={totalBookingsAllTime}
          icon={<ClipboardList className="h-5 w-5" />}
          tone="brand"
          trend={monthOverMonthChange(bookingsThisMonth, bookingsLastMonth)}
          sparkline={bookingsSpark}
        />
        <StatCard
          label="Available Rooms"
          value={availableRooms}
          numeric={availableRooms}
          icon={<DoorOpen className="h-5 w-5" />}
          tone="green"
          subtext={`${occupiedRooms} occupied of ${rooms.length}`}
        />
        <StatCard
          label="Check In Today"
          value={checkInsToday}
          numeric={checkInsToday}
          icon={<LogIn className="h-5 w-5" />}
          tone="amber"
          trend={monthOverMonthChange(checkInsToday, checkInsYesterday)}
          sparkline={checkInSpark}
        />
        <StatCard
          label="Check Out Today"
          value={checkOutsToday}
          numeric={checkOutsToday}
          icon={<LogOut className="h-5 w-5" />}
          tone="rose"
          trend={monthOverMonthChange(checkOutsToday, checkOutsYesterday)}
          sparkline={checkOutSpark}
        />
        <StatCard
          label="Total Revenue"
          value={formatCurrency(revenueThisMonth)}
          numeric={revenueThisMonth}
          format={formatCurrency}
          icon={<Wallet className="h-5 w-5" />}
          tone="sky"
          trend={monthOverMonthChange(revenueThisMonth, revenueLastMonth)}
          subtext="This month"
          sparkline={revenueSpark}
        />
      </div>

      {/* Row 2: donut, reservations chart, today's schedule */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <p className="mb-4 text-sm font-semibold text-slate-800 dark:text-slate-200">Booking Overview</p>
          {donutData.length === 0 ? (
            <EmptyState title="No bookings yet" />
          ) : (
            <BookingStatusDonut data={donutData} />
          )}
        </Card>

        <Card className="p-5 lg:col-span-1">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="shrink-0 text-sm font-semibold text-slate-800 dark:text-slate-200">Reservations Analytics</p>
            <div className="flex items-center gap-2">
              <div className="flex gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                {(["daily", "weekly", "monthly"] as Granularity[]).map((g) => (
                  <button
                    key={g}
                    onClick={() => setGranularity(g)}
                    className={cn(
                      "rounded-md px-2 py-1 text-xs font-medium capitalize transition-colors",
                      granularity === g ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300"
                    )}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <ChartToolbarButtons
                onDownload={reservationsChart.download}
                onFullscreen={() => reservationsChart.setFullscreen(true)}
                downloading={reservationsChart.downloading}
              />
            </div>
          </div>
          <div ref={reservationsChart.ref}>
            <ReservationsChart data={reservationsSeries} />
          </div>
        </Card>
        <ChartFullscreenDialog open={reservationsChart.fullscreen} onClose={() => reservationsChart.setFullscreen(false)} title="Reservations Analytics">
          <ReservationsChart data={reservationsSeries} />
        </ChartFullscreenDialog>

        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">Today's Schedule</p>
            <CalendarClock className="h-4 w-4 text-slate-400 dark:text-slate-500" />
          </div>
          {arrivalsToday.length === 0 && departuresToday.length === 0 ? (
            <EmptyState title="Nothing scheduled today" />
          ) : (
            <ul className="max-h-60 space-y-3 overflow-y-auto scrollbar-thin">
              {arrivalsToday.map((b) => (
                <ScheduleRow key={`arr-${b.id}`} kind="Check In" name={b.guest?.full_name ?? "Guest"} room={b.room?.room_number} tone="green" />
              ))}
              {departuresToday.map((b) => (
                <ScheduleRow key={`dep-${b.id}`} kind="Check Out" name={b.guest?.full_name ?? "Guest"} room={b.room?.room_number} tone="amber" />
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Calendar + today's check-in/out split */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <MiniCalendar highlightDates={checkInDates} checkOutDates={checkOutDates} events={calendarEvents} />
        </Card>
        <Card className="flex flex-col justify-center p-5">
          <p className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">Today's Check In / Out</p>
          {checkInOutTotal === 0 ? (
            <EmptyState title="Nothing today" />
          ) : (
            <div className="flex items-center justify-around">
              <MiniPercentDonut label="Check In" pct={checkInPct} color="#3d63f5" />
              <MiniPercentDonut label="Check Out" pct={checkOutPct} color="#0ea5e9" />
            </div>
          )}
        </Card>
      </div>

      {/* Row 3: occupancy, revenue, recent activity, quick actions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <Card className="p-5">
          <p className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Occupancy Rate</p>
          <OccupancyGauge occupied={occupiedRooms} total={rooms.length} />
        </Card>

        <Card className="p-5">
          <p className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Revenue Overview</p>
          <p className="mb-1 text-xl font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(revenueThisMonth)}</p>
          <p className="mb-2 text-xs text-slate-400 dark:text-slate-500">This month</p>
          <RevenueBarChart data={revenueDaily.map((d) => ({ label: d.label, total: d.total }))} />
        </Card>

        <Card className="p-5">
          <p className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">Recent Activity</p>
          {recentActivity.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ul className="max-h-60 space-y-3 overflow-y-auto scrollbar-thin">
              {recentActivity.map((a) => (
                <li key={a.id} className="flex items-start gap-2.5">
                  <div
                    className={cn(
                      "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                      a.type === "booking" ? "bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400" : "bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400"
                    )}
                  >
                    {a.type === "booking" ? <ClipboardList className="h-3.5 w-3.5" /> : <CreditCard className="h-3.5 w-3.5" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">{a.title}</p>
                    <p className="truncate text-xs text-slate-400 dark:text-slate-500">{a.subtitle}</p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400 dark:text-slate-500">{relativeTime(a.time)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <p className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">Quick Actions</p>
          <div className="grid grid-cols-2 gap-2">
            <QuickAction to="/bookings/new" label="New Booking" icon={<PlusCircle className="h-4 w-4" />} tone="blue" />
            <QuickAction to="/rooms" label="Manage Rooms" icon={<DoorOpen className="h-4 w-4" />} tone="green" />
            <QuickAction to="/services" label="Services" icon={<SparklesIcon className="h-4 w-4" />} tone="amber" />
            <QuickAction to="/transactions" label="Export CSV" icon={<Download className="h-4 w-4" />} tone="brand" />
          </div>
          {profile?.role === "admin" && (
            <Link to="/settings/users" className="mt-2 block">
              <Button variant="outline" size="sm" className="w-full">
                <UserPlus className="h-4 w-4" /> Add Staff Account
              </Button>
            </Link>
          )}
        </Card>
      </div>

      {/* Financial Overview — income vs expenses, category breakdown, trend, net profit */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">Financial Overview</p>
          <Link to="/expenses" className="text-xs font-medium text-brand-600 hover:text-brand-700">
            Manage Expenses →
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label="Revenue This Month"
            value={formatCurrency(revenueThisMonth)}
            numeric={revenueThisMonth}
            format={formatCurrency}
            icon={<TrendingUp className="h-5 w-5" />}
            tone="green"
          />
          <StatCard
            label="Expenses This Month"
            value={formatCurrency(expensesThisMonth)}
            numeric={expensesThisMonth}
            format={formatCurrency}
            icon={<Receipt className="h-5 w-5" />}
            tone="rose"
          />
          <StatCard
            label="Net Profit This Month"
            value={formatCurrency(netProfitThisMonth)}
            numeric={netProfitThisMonth}
            format={formatCurrency}
            subtext="Revenue − Expenses"
            icon={<PiggyBank className="h-5 w-5" />}
            tone={netProfitThisMonth >= 0 ? "brand" : "rose"}
          />
        </div>

        {/* Big, full-width chart — the dashboard's primary financial view */}
        <Card className="p-5 sm:p-6">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-base font-semibold text-slate-900 dark:text-slate-100">Monthly Income vs Expenses</p>
              <p className="text-xs text-slate-400 dark:text-slate-500">Last 6 months</p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Income
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Expenses
                </span>
              </div>
              <ChartToolbarButtons
                onDownload={incomeVsExpenseChart.download}
                onFullscreen={() => incomeVsExpenseChart.setFullscreen(true)}
                downloading={incomeVsExpenseChart.downloading}
              />
            </div>
          </div>
          <div ref={incomeVsExpenseChart.ref}>
            <IncomeVsExpenseChart data={incomeVsExpenseSeries} height="h-72 sm:h-80" showLegend={false} />
          </div>
        </Card>
        <ChartFullscreenDialog open={incomeVsExpenseChart.fullscreen} onClose={() => incomeVsExpenseChart.setFullscreen(false)} title="Monthly Income vs Expenses">
          <IncomeVsExpenseChart data={incomeVsExpenseSeries} height="h-full" showLegend={false} />
        </ChartFullscreenDialog>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <p className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Expense Category Breakdown</p>
            {categoryBreakdown.length === 0 ? <EmptyState title="No expenses yet" /> : <ExpenseCategoryDonut data={categoryBreakdown} />}
          </Card>
          <Card className="p-5">
            <p className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Monthly Expense Trend</p>
            <ExpenseTrendChart data={expenseTrendSeries} />
          </Card>
        </div>
      </div>

      {/* keep a couple of light "everything at a glance" callouts below the fold */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card className="p-5 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Current Guests</p>
            <p className="text-xl font-semibold text-slate-900 dark:text-slate-100">{statusCounts.checked_in}</p>
          </div>
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400">
            <Users className="h-5 w-5" />
          </div>
        </Card>
        <Card className="p-5 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Pending Balance</p>
            <p className="text-xl font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(pendingBalance)}</p>
            <p className="text-xs text-slate-400 dark:text-slate-500">Confirmed and checked-in bookings</p>
            {unpaidAfterStay > 0 && (
              <p className="mt-1 text-sm font-medium text-rose-600 dark:text-rose-400">
                Unpaid after check-out: {formatCurrency(unpaidAfterStay)}
              </p>
            )}
          </div>
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400">
            <Wallet className="h-5 w-5" />
          </div>
        </Card>
      </div>
    </div>
  );
}

function ScheduleRow({
  kind,
  name,
  room,
  tone,
}: {
  kind: string;
  name: string;
  room?: string;
  tone: "green" | "amber";
}) {
  return (
    <li className="flex items-center gap-3">
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          tone === "green" ? "bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400" : "bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400"
        )}
      >
        {tone === "green" ? <LogIn className="h-4 w-4" /> : <LogOut className="h-4 w-4" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">{name}</p>
        <p className="text-xs text-slate-400 dark:text-slate-500">Room {room ?? "—"}</p>
      </div>
      <Badge tone={tone === "green" ? "green" : "amber"}>{kind}</Badge>
    </li>
  );
}

function QuickAction({
  to,
  label,
  icon,
  tone,
}: {
  to: string;
  label: string;
  icon: React.ReactNode;
  tone: "blue" | "green" | "amber" | "brand";
}) {
  const toneClasses: Record<string, string> = {
    blue: "bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-500/15",
    green: "bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400 hover:bg-green-100 dark:hover:bg-green-500/15",
    amber: "bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-500/15",
    brand: "bg-brand-50 dark:bg-brand-500/10 text-brand-600 dark:text-brand-400 hover:bg-brand-100 dark:hover:bg-brand-500/15",
  };
  return (
    <Link
      to={to}
      className={cn("flex flex-col items-start gap-2 rounded-xl p-3 text-sm font-medium transition-colors", toneClasses[tone])}
    >
      {icon}
      {label}
    </Link>
  );
}
