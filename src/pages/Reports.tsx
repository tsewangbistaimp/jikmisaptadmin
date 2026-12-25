import * as React from "react";
import { toast } from "sonner";
import { Wallet, CalendarDays, ListTree, LineChart as LineChartIcon, BedDouble, CalendarCheck, SlidersHorizontal } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Input, Label } from "@/components/ui/input";
import { ExportMenu } from "@/components/ui/export-menu";
import { FactList, FactRow } from "@/components/ui/fact-row";
import { FilterChips, MoreSection, SectionTiles } from "@/components/ui/choice";
import { RevenueBarChart, ExpenseTrendChart, IncomeVsExpenseChart, ExpenseCategoryDonut } from "@/components/dashboard/DashboardWidgets";
import { ProfitTrendChart, TrendLineChart, DateRangeFilterBar, AdvancedFiltersBar } from "@/components/reports/ReportWidgets";
import { FinancialCalendar } from "@/components/reports/FinancialCalendar";
import { DayDetailDialog } from "@/components/reports/DayDetailDialog";
import RoomRevenueReport from "@/components/reports/RoomRevenueReport";
import { cn, formatCurrency, formatDateTime, formatDate, todayISO } from "@/lib/utils";
import { PAYMENT_METHOD_LABELS, EXPENSE_PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { sumByDay, sumByWeek, sumByMonth, sumByYear, monthOverMonthChange } from "@/lib/dashboard-helpers";
import {
  getPresetRange,
  sumInRange,
  filterInRange,
  buildDailyNet,
  buildLedger,
  netTransactionAmount,
  roomNightsInRange,
  aggregateByRoom,
  averageStay,
  growthPct,
  type DateRangePreset,
} from "@/lib/report-helpers";
import { amountToCollect, isStay, unpaidAfterCheckout } from "@/lib/money";
import { addDaysISO, addMonthsISO, calendarDate, calendarDateISO, monthStartISO, nepalDay } from "@/lib/nepal-time";
import { occupiedRoomIds } from "@/lib/stays";
import { fetchAll } from "@/lib/fetch-all";
import type { Room } from "@/lib/database.types";

// ---------------------------------------------------------------------------
// Row shapes fetched for this page. Kept local (not reusing Dashboard's
// interfaces) because Reports needs a couple of extra fields (payment
// method, transaction_type, remaining_balance) that Dashboard doesn't.
// ---------------------------------------------------------------------------
interface ReportBooking {
  id: string;
  room_id: string;
  guest_id: string;
  check_in: string;
  check_out: string;
  booking_status: string;
  total_amount: number;
  advance_paid: number;
  remaining_balance: number;
  created_at: string;
  payment_status: string;
  guest: { full_name: string } | null;
}

interface ReportTransaction {
  id: string;
  booking_id: string | null;
  amount: number;
  created_at: string;
  payment_method: string;
  transaction_type: string;
  booking: { booking_number: string } | null;
  guest: { full_name: string } | null;
}

interface ReportExpense {
  id: string;
  title: string;
  amount: number;
  date: string;
  payment_method: string;
  category: { name: string } | null;
}

type PLGranularity = "daily" | "weekly" | "monthly" | "yearly";
type Tab = "overview" | "analytics" | "roomRevenue" | "calendar" | "ledger" | "closing";

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "month", label: "This month" },
  { value: "year", label: "This year" },
] as const;
const H2 = "mb-1 text-[17px] font-bold tracking-[-0.01em] text-slate-900 dark:text-slate-100";

const PL_WINDOW: Record<PLGranularity, number> = { daily: 30, weekly: 12, monthly: 12, yearly: 5 };

export default function Reports() {
  const [loading, setLoading] = React.useState(true);
  const [rooms, setRooms] = React.useState<Room[]>([]);
  const [bookings, setBookings] = React.useState<ReportBooking[]>([]);
  const [transactions, setTransactions] = React.useState<ReportTransaction[]>([]);
  const [expenses, setExpenses] = React.useState<ReportExpense[]>([]);

  const [tab, setTab] = React.useState<Tab>("overview");
  const [period, setPeriod] = React.useState<"today" | "month" | "year">("month");
  const [chart, setChart] = React.useState<"in" | "out" | "profit">("in");
  const [compare, setCompare] = React.useState<"month" | "year">("month");
  const [plGranularity, setPlGranularity] = React.useState<PLGranularity>("monthly");

  const [preset, setPreset] = React.useState<DateRangePreset>("month");
  const [customFrom, setCustomFrom] = React.useState("");
  const [customTo, setCustomTo] = React.useState("");

  const [roomFilter, setRoomFilter] = React.useState("all");
  const [guestFilter, setGuestFilter] = React.useState("all");
  const [methodFilter, setMethodFilter] = React.useState("all");
  const [categoryFilter, setCategoryFilter] = React.useState("all");

  const [calendarMonth, setCalendarMonth] = React.useState(() => calendarDate(todayISO()));
  const [selectedDay, setSelectedDay] = React.useState<string | null>(null);
  const [closingDate, setClosingDate] = React.useState(() => todayISO());

  // The full-page loader shows only the first time; later refreshes are quiet.
  const hasLoadedOnce = React.useRef(false);
  const [loadError, setLoadError] = React.useState(false);

  const load = React.useCallback(async () => {
    // Reports must reconcile to the cent, unlike the Dashboard's "recent
    // trend" feed, so everything here is fetched with no lower date bound,
    // and page by page (one request returns at most 1,000 rows).
    try {
      const [roomsRes, allBookings, allTransactions, allExpenses] = await Promise.all([
        supabase.from("rooms").select("*"),
        fetchAll<ReportBooking>((from, to) =>
          supabase
            .from("bookings")
            .select(
              "id, room_id, guest_id, check_in, check_out, booking_status, total_amount, advance_paid, remaining_balance, created_at, payment_status, guest:guests(full_name)",
            )
            .order("created_at", { ascending: true })
            .order("id")
            .range(from, to),
        ),
        fetchAll<ReportTransaction>((from, to) =>
          supabase
            .from("transactions")
            .select("id, booking_id, amount, created_at, payment_method, transaction_type, booking:bookings(booking_number), guest:guests(full_name)")
            .order("created_at", { ascending: true })
            .order("id")
            .range(from, to),
        ),
        fetchAll<ReportExpense>((from, to) =>
          supabase
            .from("expenses")
            .select("id, title, amount, date, payment_method, category:expense_categories(name)")
            .order("date", { ascending: true })
            .order("id")
            .range(from, to),
        ),
      ]);
      if (roomsRes.error) throw new Error(roomsRes.error.message);

      setRooms((roomsRes.data as Room[]) ?? []);
      setBookings(allBookings);
      setTransactions(allTransactions);
      setExpenses(allExpenses);
      setLoadError(false);
      hasLoadedOnce.current = true;
    } catch {
      // Never show totals from half of the rows. Before the first load there is
      // nothing to show; after it, keep the last complete numbers.
      if (hasLoadedOnce.current) toast.error("Couldn't refresh the reports. The numbers shown may be out of date.");
      else setLoadError(true);
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  // Live refresh — same pattern as Dashboard.tsx: any booking/transaction/
  // expense change anywhere in the app should update these figures without
  // a manual reload, since this page is meant to be trusted at a glance.
  React.useEffect(() => {
    // Wait for a burst of changes to settle, then refresh once.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => load(), 600);
    };
    const channel = supabase
      .channel("reports-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "expenses" }, refresh)
      .subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [load]);

  if (loading) return <PageLoader />;
  if (loadError)
    return (
      <LoadError
        message="Couldn't load the reports."
        onRetry={() => {
          setLoading(true);
          load();
        }}
      />
    );

  // ---- Fixed today / month / year figures (independent of the filter bar) ----
  const todayRange = getPresetRange("today");
  const monthRange = getPresetRange("month");
  const yearRange = getPresetRange("year");

  const revenue = (from: string, to: string) => sumInRange(transactions, (t) => t.created_at, netTransactionAmount, from, to);
  const expenseTotal = (from: string, to: string) =>
    sumInRange(
      expenses,
      (e) => e.date,
      (e) => Number(e.amount),
      from,
      to,
    );

  const revenueToday = revenue(todayRange.from, todayRange.to);
  const expensesToday = expenseTotal(todayRange.from, todayRange.to);
  const revenueMonth = revenue(monthRange.from, monthRange.to);
  const expensesMonth = expenseTotal(monthRange.from, monthRange.to);
  const revenueYear = revenue(yearRange.from, yearRange.to);
  const expensesYear = expenseTotal(yearRange.from, yearRange.to);

  const today = todayRange.from;
  const occupiedTodayRoomIds = occupiedRoomIds(bookings, today);
  const underMaintenanceRooms = rooms.filter((r) => r.status === "maintenance").length;
  const occupiedRooms = rooms.filter((r) => occupiedTodayRoomIds.has(r.id)).length;
  const occupancyRate = rooms.length > 0 ? Math.round((occupiedRooms / rooms.length) * 100) : 0;

  const totalBookings = bookings.length;
  const activeGuests = bookings.filter((b) => b.booking_status === "checked_in").length;
  const pendingBookings = bookings.filter((b) => amountToCollect(b) > 0);
  const pendingAmount = pendingBookings.reduce((s, b) => s + amountToCollect(b), 0);
  const unpaidLeftBookings = bookings.filter((b) => unpaidAfterCheckout(b) > 0);
  const unpaidLeftAmount = unpaidLeftBookings.reduce((s, b) => s + unpaidAfterCheckout(b), 0);

  // ---- P&L trend series ----
  const n = PL_WINDOW[plGranularity];
  const incomeSeries =
    plGranularity === "daily"
      ? sumByDay(transactions, (t) => t.created_at, netTransactionAmount, n)
      : plGranularity === "weekly"
        ? sumByWeek(transactions, (t) => t.created_at, netTransactionAmount, n)
        : plGranularity === "monthly"
          ? sumByMonth(transactions, (t) => t.created_at, netTransactionAmount, n)
          : sumByYear(transactions, (t) => t.created_at, netTransactionAmount, n);
  const expenseSeries =
    plGranularity === "daily"
      ? sumByDay(
          expenses,
          (e) => e.date,
          (e) => Number(e.amount),
          n,
        )
      : plGranularity === "weekly"
        ? sumByWeek(
            expenses,
            (e) => e.date,
            (e) => Number(e.amount),
            n,
          )
        : plGranularity === "monthly"
          ? sumByMonth(
              expenses,
              (e) => e.date,
              (e) => Number(e.amount),
              n,
            )
          : sumByYear(
              expenses,
              (e) => e.date,
              (e) => Number(e.amount),
              n,
            );
  const profitSeries = incomeSeries.map((d, i) => ({ label: d.label, total: d.total - (expenseSeries[i]?.total ?? 0) }));

  // ---- Monthly & Yearly Analytics ----
  const roomById = new Map(rooms.map((r) => [r.id, r]));

  const monthBookings = bookings.filter((b) => b.check_in >= monthRange.from && b.check_in <= monthRange.to);
  const monthRoomAgg = aggregateByRoom(monthBookings);
  let bestRoom: { room: Room | undefined; revenue: number } | null = null;
  let mostBookedRoom: { room: Room | undefined; count: number } | null = null;
  for (const agg of monthRoomAgg.values()) {
    if (!bestRoom || agg.revenue > bestRoom.revenue) bestRoom = { room: roomById.get(agg.roomId), revenue: agg.revenue };
    if (!mostBookedRoom || agg.bookingCount > mostBookedRoom.count) mostBookedRoom = { room: roomById.get(agg.roomId), count: agg.bookingCount };
  }
  const avgStayMonth = averageStay(monthBookings);
  const roomNightsMonth = roomNightsInRange(bookings, monthRange.from, monthRange.to);
  const adrMonth = roomNightsMonth > 0 ? revenueMonth / roomNightsMonth : 0;

  const lastMonthRange = getPresetRange("lastMonth");
  const revenueLastMonth = revenue(lastMonthRange.from, lastMonthRange.to);
  const expensesLastMonth = expenseTotal(lastMonthRange.from, lastMonthRange.to);
  const momRevenueChange = monthOverMonthChange(revenueMonth, revenueLastMonth);
  const momExpenseChange = monthOverMonthChange(expensesMonth, expensesLastMonth);
  const momProfitChange = monthOverMonthChange(revenueMonth - expensesMonth, revenueLastMonth - expensesLastMonth);

  const lastYearFrom = `${Number(yearRange.from.slice(0, 4)) - 1}-01-01`;
  const lastYearTo = `${Number(yearRange.from.slice(0, 4)) - 1}-12-31`;
  const revenueLastYear = revenue(lastYearFrom, lastYearTo);
  const expensesLastYear = expenseTotal(lastYearFrom, lastYearTo);
  const revenueGrowthPct = growthPct(revenueYear, revenueLastYear);
  const profitGrowthPct = growthPct(revenueYear - expensesYear, revenueLastYear - expensesLastYear);

  const yearlyIncomeSeries = sumByYear(transactions, (t) => t.created_at, netTransactionAmount, 5);
  const yearlyExpenseSeries = sumByYear(
    expenses,
    (e) => e.date,
    (e) => Number(e.amount),
    5,
  );
  const yearlyCombinedSeries = yearlyIncomeSeries.map((y, i) => ({ label: y.label, income: y.total, expenses: yearlyExpenseSeries[i]?.total ?? 0 }));
  const yearlyProfitSeries = yearlyIncomeSeries.map((y, i) => ({ label: y.label, total: y.total - (yearlyExpenseSeries[i]?.total ?? 0) }));

  const allTimeRoomAgg = aggregateByRoom(bookings);
  const roomRevenueShare = Array.from(allTimeRoomAgg.values())
    .map((agg) => ({ name: roomById.get(agg.roomId)?.room_number ?? "Unknown", value: agg.revenue }))
    .sort((a, b) => b.value - a.value);

  // ---- Ledger tab filter option lists ----
  const roomOptions = rooms.map((r) => ({ value: r.id, label: `${r.room_number} · ${r.room_type}` }));
  const guestOptions = Array.from(new Set(transactions.map((t) => t.guest?.full_name).filter((n): n is string => !!n)))
    .sort()
    .map((n) => ({ value: n, label: n }));
  const methodOptions = Array.from(new Set([...Object.keys(PAYMENT_METHOD_LABELS), ...Object.keys(EXPENSE_PAYMENT_METHOD_LABELS)])).map((v) => ({
    value: v,
    label: PAYMENT_METHOD_LABELS[v] ?? EXPENSE_PAYMENT_METHOD_LABELS[v] ?? v,
  }));
  const categoryOptions = Array.from(new Set(expenses.map((e) => e.category?.name).filter((n): n is string => !!n)))
    .sort()
    .map((n) => ({ value: n, label: n }));

  // ---- Calendar tab data ----
  const monthStart = monthStartISO(calendarDateISO(calendarMonth));
  const monthEnd = addDaysISO(addMonthsISO(monthStart, 1), -1);
  const dailyNet = buildDailyNet(
    transactions,
    (t) => t.created_at,
    netTransactionAmount,
    expenses,
    (e) => e.date,
    (e) => Number(e.amount),
    monthStart,
    monthEnd,
  );
  const dayTransactions = selectedDay ? transactions.filter((t) => nepalDay(t.created_at) === selectedDay) : [];
  const dayExpenses = selectedDay ? expenses.filter((e) => e.date === selectedDay) : [];

  // ---- Ledger tab data ----
  // Room/Guest/Category are each only meaningful for one side of the
  // ledger (a room or guest only applies to income; a category only
  // applies to expenses) — so setting one of those narrows to just its
  // matching row type and clears the other, rather than showing an
  // unfiltered mix. Payment Method applies to both and simply narrows.
  const filterRange = getPresetRange(preset, { from: customFrom, to: customTo });
  let ledgerTransactions = filterInRange(transactions, (t) => t.created_at, filterRange.from, filterRange.to);
  let ledgerExpenses = filterInRange(expenses, (e) => e.date, filterRange.from, filterRange.to);

  if (roomFilter !== "all") {
    const roomBookingIds = new Set(bookings.filter((b) => b.room_id === roomFilter).map((b) => b.id));
    ledgerTransactions = ledgerTransactions.filter((t) => !!t.booking_id && roomBookingIds.has(t.booking_id));
    ledgerExpenses = [];
  }
  if (guestFilter !== "all") {
    ledgerTransactions = ledgerTransactions.filter((t) => t.guest?.full_name === guestFilter);
    ledgerExpenses = [];
  }
  if (categoryFilter !== "all") {
    ledgerExpenses = ledgerExpenses.filter((e) => e.category?.name === categoryFilter);
    ledgerTransactions = [];
  }
  if (methodFilter !== "all") {
    ledgerTransactions = ledgerTransactions.filter((t) => t.payment_method === methodFilter);
    ledgerExpenses = ledgerExpenses.filter((e) => e.payment_method === methodFilter);
  }

  const ledger = buildLedger(ledgerTransactions, ledgerExpenses);

  const exportLedgerCsv = () => {
    const header = ["Date", "Type", "Description", "Income", "Expense", "Running Balance", "Payment Method", "Reference", "Guest", "Booking"];
    const rows = ledger.map((r) => [
      r.date,
      r.type,
      r.description,
      r.income || "",
      r.expense || "",
      r.runningBalance,
      PAYMENT_METHOD_LABELS[r.paymentMethod] ?? r.paymentMethod,
      r.reference,
      r.guest,
      r.booking,
    ]);
    const csv = [header, ...rows].map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ledger-${filterRange.from}-to-${filterRange.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportLedgerExcel = async () => {
    const { downloadExcelWorkbook } = await import("@/lib/export-excel");
    downloadExcelWorkbook(`ledger-${filterRange.from}-to-${filterRange.to}.xlsx`, [
      {
        name: "Ledger",
        columns: [
          { header: "Date", key: "date" },
          { header: "Type", key: "type" },
          { header: "Description", key: "description" },
          { header: "Income", key: "income", numeric: true },
          { header: "Expense", key: "expense", numeric: true },
          { header: "Running Balance", key: "balance", numeric: true },
          { header: "Payment Method", key: "method" },
          { header: "Reference", key: "reference" },
          { header: "Guest", key: "guest" },
          { header: "Booking", key: "booking" },
        ],
        rows: ledger.map((r) => ({
          date: r.date,
          type: r.type,
          description: r.description,
          income: r.income,
          expense: r.expense,
          balance: r.runningBalance,
          method: PAYMENT_METHOD_LABELS[r.paymentMethod] ?? r.paymentMethod,
          reference: r.reference,
          guest: r.guest,
          booking: r.booking,
        })),
      },
    ]);
  };

  const exportLedgerPdf = async () => {
    const { downloadPdfReport } = await import("@/lib/export-pdf");
    const totalIncome = ledger.reduce((s, r) => s + r.income, 0);
    const totalExpense = ledger.reduce((s, r) => s + r.expense, 0);
    downloadPdfReport({
      title: "Financial Ledger",
      subtitle: `${filterRange.from} to ${filterRange.to} · ${ledger.length} entries`,
      summary: [
        { label: "Total Income", value: formatCurrency(totalIncome), tone: "positive" },
        { label: "Total Expenses", value: formatCurrency(totalExpense), tone: "negative" },
        { label: "Net Balance", value: formatCurrency(totalIncome - totalExpense) },
      ],
      sections: [
        {
          columns: ["Date", "Type", "Description", "Income", "Expense", "Balance", "Guest/Booking"],
          rows: ledger.map((r) => [
            r.date,
            r.type,
            r.description,
            r.income ? formatCurrency(r.income) : "—",
            r.expense ? formatCurrency(r.expense) : "—",
            formatCurrency(r.runningBalance),
            [r.guest, r.booking].filter(Boolean).join(" · ") || "—",
          ]),
        },
      ],
      filename: `ledger-${filterRange.from}-to-${filterRange.to}.pdf`,
    });
  };

  // ---- Full-report export (Overview tab) — the multi-sheet workbook and
  // branded PDF statement requested for "Advanced Export System". Uses
  // fixed 12-month / 5-year windows regardless of the P&L toggle above, so
  // the exported report is always complete rather than matching whatever
  // granularity happened to be selected on screen.
  const exportFullExcel = async () => {
    const { downloadExcelWorkbook } = await import("@/lib/export-excel");
    const monthlyIncome = sumByMonth(transactions, (t) => t.created_at, netTransactionAmount, 12);
    const monthlyExpense = sumByMonth(
      expenses,
      (e) => e.date,
      (e) => Number(e.amount),
      12,
    );
    const yearlyIncome = sumByYear(transactions, (t) => t.created_at, netTransactionAmount, 5);
    const yearlyExpense = sumByYear(
      expenses,
      (e) => e.date,
      (e) => Number(e.amount),
      5,
    );
    const allTimeRevenue = transactions.reduce((s, t) => s + netTransactionAmount(t), 0);
    const allTimeExpense = expenses.reduce((s, e) => s + Number(e.amount), 0);

    downloadExcelWorkbook(`jikmis-apartment-report-${todayRange.from}.xlsx`, [
      {
        name: "Totals",
        columns: [
          { header: "Metric", key: "metric" },
          { header: "Value", key: "value" },
        ],
        rows: [
          { metric: "Total Revenue (All Time)", value: allTimeRevenue },
          { metric: "Total Expenses (All Time)", value: allTimeExpense },
          { metric: "Net Profit (All Time)", value: allTimeRevenue - allTimeExpense },
          { metric: "Total Bookings", value: totalBookings },
          { metric: "Total Transactions", value: transactions.length },
          { metric: "Total Expense Entries", value: expenses.length },
          { metric: "Occupancy Rate Today (%)", value: occupancyRate },
          { metric: "Pending Payments (count)", value: pendingBookings.length },
          { metric: "Pending Payments (amount)", value: pendingAmount },
          { metric: "Unpaid After Check-out (count)", value: unpaidLeftBookings.length },
          { metric: "Unpaid After Check-out (amount)", value: unpaidLeftAmount },
        ],
      },
      {
        name: "Profit and Loss",
        columns: [
          { header: "Period", key: "period" },
          { header: "Revenue", key: "revenue", numeric: true },
          { header: "Expenses", key: "expenses", numeric: true },
          { header: "Net Profit", key: "profit", numeric: true },
        ],
        rows: [
          { period: "Today", revenue: revenueToday, expenses: expensesToday, profit: revenueToday - expensesToday },
          { period: "This Month", revenue: revenueMonth, expenses: expensesMonth, profit: revenueMonth - expensesMonth },
          { period: "This Year", revenue: revenueYear, expenses: expensesYear, profit: revenueYear - expensesYear },
        ],
      },
      {
        name: "Monthly Summary",
        columns: [
          { header: "Month", key: "month" },
          { header: "Revenue", key: "revenue", numeric: true },
          { header: "Expenses", key: "expenses", numeric: true },
          { header: "Net Profit", key: "profit", numeric: true },
        ],
        rows: monthlyIncome.map((m, i) => ({
          month: m.label,
          revenue: m.total,
          expenses: monthlyExpense[i]?.total ?? 0,
          profit: m.total - (monthlyExpense[i]?.total ?? 0),
        })),
      },
      {
        name: "Yearly Summary",
        columns: [
          { header: "Year", key: "year" },
          { header: "Revenue", key: "revenue", numeric: true },
          { header: "Expenses", key: "expenses", numeric: true },
          { header: "Net Profit", key: "profit", numeric: true },
        ],
        rows: yearlyIncome.map((y, i) => ({
          year: y.label,
          revenue: y.total,
          expenses: yearlyExpense[i]?.total ?? 0,
          profit: y.total - (yearlyExpense[i]?.total ?? 0),
        })),
      },
      {
        name: "Transactions",
        columns: [
          { header: "Date", key: "date" },
          { header: "Guest", key: "guest" },
          { header: "Booking", key: "booking" },
          { header: "Amount", key: "amount", numeric: true },
          { header: "Method", key: "method" },
          { header: "Type", key: "type" },
        ],
        rows: transactions.map((t) => ({
          date: formatDateTime(t.created_at),
          guest: t.guest?.full_name ?? "",
          booking: t.booking?.booking_number ?? "",
          amount: netTransactionAmount(t),
          method: PAYMENT_METHOD_LABELS[t.payment_method] ?? t.payment_method,
          type: t.transaction_type,
        })),
      },
      {
        name: "Expenses",
        columns: [
          { header: "Date", key: "date" },
          { header: "Title", key: "title" },
          { header: "Category", key: "category" },
          { header: "Amount", key: "amount", numeric: true },
          { header: "Method", key: "method" },
        ],
        rows: expenses.map((e) => ({
          date: e.date,
          title: e.title,
          category: e.category?.name ?? "",
          amount: Number(e.amount),
          method: e.payment_method,
        })),
      },
    ]);
  };

  const exportFullPdf = async () => {
    const { downloadPdfReport } = await import("@/lib/export-pdf");
    const monthlyIncome = sumByMonth(transactions, (t) => t.created_at, netTransactionAmount, 12);
    const monthlyExpense = sumByMonth(
      expenses,
      (e) => e.date,
      (e) => Number(e.amount),
      12,
    );
    const yearlyIncome = sumByYear(transactions, (t) => t.created_at, netTransactionAmount, 5);
    const yearlyExpense = sumByYear(
      expenses,
      (e) => e.date,
      (e) => Number(e.amount),
      5,
    );

    downloadPdfReport({
      title: "Financial Report",
      subtitle: `Summary as of ${todayRange.from}`,
      summary: [
        { label: "Today's Profit", value: formatCurrency(revenueToday - expensesToday), tone: revenueToday - expensesToday >= 0 ? "positive" : "negative" },
        { label: "Monthly Profit", value: formatCurrency(revenueMonth - expensesMonth), tone: revenueMonth - expensesMonth >= 0 ? "positive" : "negative" },
        { label: "Yearly Profit", value: formatCurrency(revenueYear - expensesYear), tone: revenueYear - expensesYear >= 0 ? "positive" : "negative" },
        { label: "Occupancy", value: `${occupancyRate}%` },
      ],
      sections: [
        {
          title: "Profit & Loss Summary",
          columns: ["Period", "Revenue", "Expenses", "Net Profit"],
          rows: [
            ["Today", formatCurrency(revenueToday), formatCurrency(expensesToday), formatCurrency(revenueToday - expensesToday)],
            ["This Month", formatCurrency(revenueMonth), formatCurrency(expensesMonth), formatCurrency(revenueMonth - expensesMonth)],
            ["This Year", formatCurrency(revenueYear), formatCurrency(expensesYear), formatCurrency(revenueYear - expensesYear)],
          ],
        },
        {
          title: "Monthly Trend (Last 12 Months)",
          columns: ["Month", "Revenue", "Expenses", "Net Profit"],
          rows: monthlyIncome.map((m, i) => [
            m.label,
            formatCurrency(m.total),
            formatCurrency(monthlyExpense[i]?.total ?? 0),
            formatCurrency(m.total - (monthlyExpense[i]?.total ?? 0)),
          ]),
        },
        {
          title: "Yearly Trend",
          columns: ["Year", "Revenue", "Expenses", "Net Profit"],
          rows: yearlyIncome.map((y, i) => [
            y.label,
            formatCurrency(y.total),
            formatCurrency(yearlyExpense[i]?.total ?? 0),
            formatCurrency(y.total - (yearlyExpense[i]?.total ?? 0)),
          ]),
        },
      ],
      filename: `jikmis-apartment-report-${todayRange.from}.pdf`,
    });
  };

  // ---- Daily Closing Report (Closing tab) — a one-click end-of-day summary
  // for a single chosen date (defaults to today). Pending payments/occupancy
  // reflect the live snapshot rather than a historical reconstruction, which
  // is the right behaviour when closing out today but is a known simplification
  // if an admin picks a past date to re-print a closing report.
  const closingTransactions = transactions.filter((t) => nepalDay(t.created_at) === closingDate);
  const closingExpenses = expenses.filter((e) => e.date === closingDate);
  const closingRevenue = closingTransactions.reduce((s, t) => s + netTransactionAmount(t), 0);
  const closingExpenseTotal = closingExpenses.reduce((s, e) => s + Number(e.amount), 0);
  const closingProfit = closingRevenue - closingExpenseTotal;
  const closingCash = closingTransactions.filter((t) => t.payment_method === "cash").reduce((s, t) => s + netTransactionAmount(t), 0);
  const closingBank = closingTransactions.filter((t) => t.payment_method === "bank_transfer").reduce((s, t) => s + netTransactionAmount(t), 0);
  const closingOnline = closingTransactions
    .filter((t) => t.payment_method === "esewa" || t.payment_method === "khalti")
    .reduce((s, t) => s + netTransactionAmount(t), 0);
  const closingCheckIns = bookings.filter((b) => b.check_in === closingDate && isStay(b));
  const closingCheckOuts = bookings.filter((b) => b.check_out === closingDate && isStay(b));
  const closingOccupiedRoomIds = occupiedRoomIds(bookings, closingDate);
  const closingOccupancyRate = rooms.length > 0 ? Math.round((rooms.filter((r) => closingOccupiedRoomIds.has(r.id)).length / rooms.length) * 100) : 0;

  const exportClosingExcel = async () => {
    const { downloadExcelWorkbook } = await import("@/lib/export-excel");
    downloadExcelWorkbook(`daily-closing-${closingDate}.xlsx`, [
      {
        name: "Daily Closing",
        columns: [
          { header: "Metric", key: "metric" },
          { header: "Value", key: "value" },
        ],
        rows: [
          { metric: "Date", value: closingDate },
          { metric: "Revenue", value: closingRevenue },
          { metric: "Expenses", value: closingExpenseTotal },
          { metric: "Net Profit", value: closingProfit },
          { metric: "Cash", value: closingCash },
          { metric: "Bank Transfer", value: closingBank },
          { metric: "Online (eSewa/Khalti)", value: closingOnline },
          { metric: "Pending Payments (amount)", value: pendingAmount },
          { metric: "Unpaid After Check-out (amount)", value: unpaidLeftAmount },
          { metric: "Check-ins", value: closingCheckIns.length },
          { metric: "Check-outs", value: closingCheckOuts.length },
          { metric: "Occupancy Rate (%)", value: closingOccupancyRate },
        ],
      },
      {
        name: "Transactions",
        columns: [
          { header: "Time", key: "time" },
          { header: "Guest", key: "guest" },
          { header: "Booking", key: "booking" },
          { header: "Amount", key: "amount", numeric: true },
          { header: "Method", key: "method" },
          { header: "Type", key: "type" },
        ],
        rows: closingTransactions.map((t) => ({
          time: formatDateTime(t.created_at),
          guest: t.guest?.full_name ?? "",
          booking: t.booking?.booking_number ?? "",
          amount: netTransactionAmount(t),
          method: PAYMENT_METHOD_LABELS[t.payment_method] ?? t.payment_method,
          type: t.transaction_type,
        })),
      },
      {
        name: "Expenses",
        columns: [
          { header: "Title", key: "title" },
          { header: "Category", key: "category" },
          { header: "Amount", key: "amount", numeric: true },
          { header: "Method", key: "method" },
        ],
        rows: closingExpenses.map((e) => ({
          title: e.title,
          category: e.category?.name ?? "",
          amount: Number(e.amount),
          method: e.payment_method,
        })),
      },
    ]);
  };

  const exportClosingPdf = async () => {
    const { downloadPdfReport } = await import("@/lib/export-pdf");
    downloadPdfReport({
      title: "Daily Closing Report",
      subtitle: formatDate(closingDate),
      summary: [
        { label: "Revenue", value: formatCurrency(closingRevenue), tone: "positive" },
        { label: "Expenses", value: formatCurrency(closingExpenseTotal), tone: "negative" },
        { label: "Net Profit", value: formatCurrency(closingProfit), tone: closingProfit >= 0 ? "positive" : "negative" },
        { label: "Occupancy", value: `${closingOccupancyRate}%` },
      ],
      sections: [
        {
          title: "Cash Flow Split",
          columns: ["Cash", "Bank Transfer", "Online (eSewa/Khalti)", "Pending Payments", "Unpaid After Check-out", "Check-ins", "Check-outs"],
          rows: [
            [
              formatCurrency(closingCash),
              formatCurrency(closingBank),
              formatCurrency(closingOnline),
              formatCurrency(pendingAmount),
              formatCurrency(unpaidLeftAmount),
              String(closingCheckIns.length),
              String(closingCheckOuts.length),
            ],
          ],
        },
        {
          title: "Transactions",
          columns: ["Time", "Guest", "Booking", "Amount", "Method", "Type"],
          rows: closingTransactions.map((t) => [
            formatDateTime(t.created_at),
            t.guest?.full_name ?? "—",
            t.booking?.booking_number ?? "—",
            formatCurrency(netTransactionAmount(t)),
            PAYMENT_METHOD_LABELS[t.payment_method] ?? t.payment_method,
            t.transaction_type,
          ]),
        },
        {
          title: "Expenses",
          columns: ["Title", "Category", "Amount", "Method"],
          rows: closingExpenses.map((e) => [e.title, e.category?.name ?? "—", formatCurrency(Number(e.amount)), e.payment_method]),
        },
      ],
      filename: `daily-closing-${closingDate}.pdf`,
    });
  };

  const money = {
    today: { in: revenueToday, out: expensesToday },
    month: { in: revenueMonth, out: expensesMonth },
    year: { in: revenueYear, out: expensesYear },
  }[period];
  const activeFilters = [roomFilter, guestFilter, methodFilter, categoryFilter].filter((v) => v !== "all").length;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Reports</h1>
        </div>
        <div className="shrink-0">
          <ExportMenu label="Download" onExcel={exportFullExcel} onPdf={exportFullPdf} />
        </div>
      </div>

      <SectionTiles
        label="Which report"
        value={tab}
        onChange={setTab}
        tiles={[
          { value: "overview", label: "Money", icon: Wallet },
          { value: "analytics", label: "Compare", icon: LineChartIcon },
          { value: "roomRevenue", label: "Rooms", icon: BedDouble },
          { value: "calendar", label: "Calendar", icon: CalendarDays },
          { value: "ledger", label: "Full list", icon: ListTree },
          { value: "closing", label: "End of day", icon: CalendarCheck },
        ]}
      />

      {tab === "overview" && (
        <div className="space-y-5">
          <FilterChips label="Which period" options={PERIODS} value={period} onChange={setPeriod} />
          <Card className="px-5 py-2">
            <FactList>
              <FactRow label="Money in" value={formatCurrency(money.in)} tone="good" />
              <FactRow label="Money out" value={formatCurrency(money.out)} tone="bad" />
              <FactRow
                label="Profit"
                hint="Money in minus money out"
                value={formatCurrency(money.in - money.out)}
                strong
                tone={money.in - money.out >= 0 ? undefined : "bad"}
              />
            </FactList>
          </Card>

          <Card className="px-5 pb-2 pt-5">
            <h2 className={H2}>Right now</h2>
            <FactList>
              <FactRow
                label="Rooms in use"
                hint={`${occupiedRooms} of ${rooms.length} rooms${underMaintenanceRooms > 0 ? `, ${underMaintenanceRooms} in maintenance` : ""}`}
                value={`${occupancyRate}%`}
              />
              <FactRow label="Guests staying" value={activeGuests} />
              <FactRow
                label="Still to collect"
                hint={`${pendingBookings.length} booking${pendingBookings.length === 1 ? "" : "s"}`}
                value={formatCurrency(pendingAmount)}
              />
              {unpaidLeftAmount > 0 && (
                <FactRow
                  label="Left without paying all"
                  hint={`${unpaidLeftBookings.length} booking${unpaidLeftBookings.length === 1 ? "" : "s"}, already checked out`}
                  value={formatCurrency(unpaidLeftAmount)}
                  tone="bad"
                />
              )}
              <FactRow label="All bookings so far" value={totalBookings} />
            </FactList>
          </Card>

          <Card className="space-y-4 p-5">
            <h2 className={H2}>Chart</h2>
            <FilterChips
              inset
              label="What the chart shows"
              value={chart}
              onChange={setChart}
              options={[
                { value: "in", label: "Money in" },
                { value: "out", label: "Money out" },
                { value: "profit", label: "Profit" },
              ]}
            />
            {chart === "in" ? (
              <RevenueBarChart data={incomeSeries} />
            ) : chart === "out" ? (
              <ExpenseTrendChart data={expenseSeries} />
            ) : (
              <ProfitTrendChart data={profitSeries} />
            )}
            <FilterChips
              inset
              label="Each bar is"
              value={plGranularity}
              onChange={setPlGranularity}
              options={[
                { value: "daily", label: "Days" },
                { value: "weekly", label: "Weeks" },
                { value: "monthly", label: "Months" },
                { value: "yearly", label: "Years" },
              ]}
            />
          </Card>
        </div>
      )}

      {tab === "analytics" && (
        <div className="space-y-5">
          <FilterChips
            label="What to compare"
            value={compare}
            onChange={setCompare}
            options={[
              { value: "month", label: "This month" },
              { value: "year", label: "This year" },
            ]}
          />
          {compare === "month" ? (
            <>
              <Card className="px-5 py-2">
                <FactList>
                  <FactRow label="Money in" hint={changeText(momRevenueChange, "last month")} value={formatCurrency(revenueMonth)} />
                  <FactRow label="Money out" hint={changeText(momExpenseChange, "last month")} value={formatCurrency(expensesMonth)} />
                  <FactRow
                    label="Profit"
                    hint={changeText(momProfitChange, "last month")}
                    value={formatCurrency(revenueMonth - expensesMonth)}
                    strong
                    tone={revenueMonth - expensesMonth >= 0 ? undefined : "bad"}
                  />
                </FactList>
              </Card>
              <Card className="px-5 pb-2 pt-5">
                <h2 className={H2}>Rooms</h2>
                <FactList>
                  <FactRow label="Earned most" hint={bestRoom?.room?.room_number ?? "Nothing yet"} value={bestRoom ? formatCurrency(bestRoom.revenue) : "—"} />
                  <FactRow
                    label="Booked most"
                    hint={mostBookedRoom?.room?.room_number ?? "Nothing yet"}
                    value={mostBookedRoom ? `${mostBookedRoom.count} booking${mostBookedRoom.count === 1 ? "" : "s"}` : "—"}
                  />
                  <FactRow label="Average for one night" hint="For each room with a guest" value={formatCurrency(adrMonth)} />
                  <FactRow label="Average stay" value={`${avgStayMonth.toFixed(1)} nights`} />
                  <FactRow label="Rooms in use now" value={`${occupancyRate}%`} />
                </FactList>
              </Card>
            </>
          ) : (
            <>
              <Card className="px-5 py-2">
                <FactList>
                  <FactRow label="Money in" hint={changeText(revenueGrowthPct, "last year")} value={formatCurrency(revenueYear)} />
                  <FactRow label="Money out" value={formatCurrency(expensesYear)} />
                  <FactRow
                    label="Profit"
                    hint={changeText(profitGrowthPct, "last year")}
                    value={formatCurrency(revenueYear - expensesYear)}
                    strong
                    tone={revenueYear - expensesYear >= 0 ? undefined : "bad"}
                  />
                  <FactRow label="Money in last year" value={formatCurrency(revenueLastYear)} />
                </FactList>
              </Card>
              <Card>
                <MoreSection lazy title="Money in and out" hint="Chart, last 5 years" className="border-0">
                  <IncomeVsExpenseChart data={yearlyCombinedSeries} height="h-56" />
                </MoreSection>
              </Card>
              <Card>
                <MoreSection lazy title="Profit" hint="Chart, last 5 years" className="border-0">
                  <TrendLineChart data={yearlyProfitSeries} />
                </MoreSection>
              </Card>
              <Card>
                <MoreSection lazy title="Money from each room" hint="Chart, all time" className="border-0">
                  {roomRevenueShare.length === 0 ? <EmptyState title="No bookings yet" /> : <ExpenseCategoryDonut data={roomRevenueShare} />}
                </MoreSection>
              </Card>
            </>
          )}
        </div>
      )}

      {tab === "roomRevenue" && <RoomRevenueReport bookings={bookings} rooms={rooms} />}

      {tab === "calendar" && (
        <Card className="p-5 sm:p-6">
          <FinancialCalendar dailyNet={dailyNet} onSelectDay={setSelectedDay} month={calendarMonth} onMonthChange={setCalendarMonth} />
        </Card>
      )}

      {tab === "ledger" && (
        <div className="space-y-4">
          <DateRangeFilterBar
            preset={preset}
            onPresetChange={setPreset}
            customFrom={customFrom}
            customTo={customTo}
            onCustomChange={(f, t) => {
              setCustomFrom(f);
              setCustomTo(t);
            }}
          />
          <Card>
            <MoreSection
              title="Filter and download"
              hint={activeFilters > 0 ? `${activeFilters} filter${activeFilters === 1 ? "" : "s"} on` : "Room, guest, payment or category"}
              icon={SlidersHorizontal}
              className="border-0"
            >
              <div className="space-y-4">
                <AdvancedFiltersBar
                  rooms={roomOptions}
                  guests={guestOptions}
                  methods={methodOptions}
                  categories={categoryOptions}
                  roomFilter={roomFilter}
                  guestFilter={guestFilter}
                  methodFilter={methodFilter}
                  categoryFilter={categoryFilter}
                  onChange={(next) => {
                    if (next.room !== undefined) setRoomFilter(next.room);
                    if (next.guest !== undefined) setGuestFilter(next.guest);
                    if (next.method !== undefined) setMethodFilter(next.method);
                    if (next.category !== undefined) setCategoryFilter(next.category);
                  }}
                />
                <ExportMenu onCsv={exportLedgerCsv} onExcel={exportLedgerExcel} onPdf={exportLedgerPdf} />
              </div>
            </MoreSection>
          </Card>

          <Card className="overflow-hidden">
            {ledger.length === 0 ? (
              <EmptyState title="No activity in this range" description="Try a wider date range." />
            ) : (
              <>
                <ul className="divide-y divide-slate-100 md:hidden dark:divide-slate-800">
                  {ledger.map((r) => (
                    <li key={r.id} className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 font-medium text-slate-900 dark:text-slate-100">{r.guest || r.description}</p>
                        <p
                          className={cn(
                            "shrink-0 font-semibold",
                            r.type === "income" && r.income >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
                          )}
                        >
                          {r.type === "income" ? formatCurrency(r.income) : `-${formatCurrency(r.expense)}`}
                        </p>
                      </div>
                      <p className="mt-0.5 text-[13px] text-slate-500 dark:text-slate-400">
                        {[
                          formatDate(r.date),
                          (r.type === "income" ? PAYMENT_METHOD_LABELS : EXPENSE_PAYMENT_METHOD_LABELS)[r.paymentMethod] ?? r.paymentMethod,
                          r.guest && r.description,
                          r.booking,
                          r.reference !== r.booking && r.reference,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p className="text-[13px] text-slate-500 dark:text-slate-400">Total after this: {formatCurrency(r.runningBalance)}</p>
                    </li>
                  ))}
                </ul>
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <THead>
                      <TR>
                        <TH>Date</TH>
                        <TH>Type</TH>
                        <TH>Description</TH>
                        <TH>Money in</TH>
                        <TH>Money out</TH>
                        <TH>Total after this</TH>
                        <TH>Method</TH>
                        <TH>Reference</TH>
                        <TH>Guest</TH>
                        <TH>Booking</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {ledger.map((r) => (
                        <TR key={r.id}>
                          <TD>{formatDate(r.date)}</TD>
                          <TD>
                            <Badge tone={r.type === "income" ? "green" : "red"}>{r.type}</Badge>
                          </TD>
                          <TD>{r.description}</TD>
                          <TD
                            className={
                              r.income > 0
                                ? "text-emerald-600 dark:text-emerald-400 font-medium"
                                : r.income < 0
                                  ? "text-rose-600 dark:text-rose-400 font-medium"
                                  : ""
                            }
                          >
                            {r.income ? formatCurrency(r.income) : "—"}
                          </TD>
                          <TD className={r.expense ? "text-rose-600 dark:text-rose-400 font-medium" : ""}>{r.expense ? formatCurrency(r.expense) : "—"}</TD>
                          <TD
                            className={cn("font-semibold", r.runningBalance >= 0 ? "text-slate-800 dark:text-slate-200" : "text-rose-600 dark:text-rose-400")}
                          >
                            {formatCurrency(r.runningBalance)}
                          </TD>
                          <TD>{(r.type === "income" ? PAYMENT_METHOD_LABELS : EXPENSE_PAYMENT_METHOD_LABELS)[r.paymentMethod] ?? r.paymentMethod}</TD>
                          <TD>{r.reference}</TD>
                          <TD>{r.guest || "—"}</TD>
                          <TD>{r.booking || "—"}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      {tab === "closing" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <Label htmlFor="closing-date">Which day?</Label>
              <Input id="closing-date" type="date" value={closingDate} onChange={(e) => setClosingDate(e.target.value)} className="w-48" />
            </div>
            <ExportMenu label="Download this day" onExcel={exportClosingExcel} onPdf={exportClosingPdf} />
          </div>

          <Card className="px-5 py-2">
            <FactList>
              <FactRow label="Money in" value={formatCurrency(closingRevenue)} strong />
              <FactRow label="Cash" value={formatCurrency(closingCash)} />
              <FactRow label="Bank transfer" value={formatCurrency(closingBank)} />
              <FactRow label="Online" hint="eSewa or Khalti" value={formatCurrency(closingOnline)} />
            </FactList>
          </Card>
          <Card className="px-5 py-2">
            <FactList>
              <FactRow label="Money out" value={formatCurrency(closingExpenseTotal)} />
              <FactRow label="Profit" value={formatCurrency(closingProfit)} strong tone={closingProfit >= 0 ? undefined : "bad"} />
            </FactList>
          </Card>
          <Card className="px-5 py-2">
            <FactList>
              <FactRow label="Checked in" value={closingCheckIns.length} />
              <FactRow label="Checked out" value={closingCheckOuts.length} />
              <FactRow label="Rooms in use" value={`${closingOccupancyRate}%`} />
              <FactRow
                label="Still to collect"
                hint={`${pendingBookings.length} booking${pendingBookings.length === 1 ? "" : "s"}, as of now`}
                value={formatCurrency(pendingAmount)}
              />
              {unpaidLeftAmount > 0 && (
                <FactRow
                  label="Left without paying all"
                  hint={`${unpaidLeftBookings.length} booking${unpaidLeftBookings.length === 1 ? "" : "s"}, as of now`}
                  value={formatCurrency(unpaidLeftAmount)}
                  tone="bad"
                />
              )}
            </FactList>
          </Card>

          <Card className="px-5 pb-2 pt-5">
            <h2 className={H2}>Payments on {formatDate(closingDate)}</h2>
            {closingTransactions.length === 0 ? (
              <p className="py-3 text-sm text-slate-500 dark:text-slate-400">No payments on this day.</p>
            ) : (
              <FactList>
                {closingTransactions.map((t) => (
                  <FactRow
                    key={t.id}
                    label={t.guest?.full_name ?? "No guest name"}
                    hint={[
                      formatDateTime(t.created_at),
                      PAYMENT_METHOD_LABELS[t.payment_method] ?? t.payment_method,
                      t.booking?.booking_number,
                      t.transaction_type === "refund" && "Refund",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    value={`${t.transaction_type === "refund" ? "-" : ""}${formatCurrency(t.amount)}`}
                    tone={t.transaction_type === "refund" ? "bad" : undefined}
                  />
                ))}
              </FactList>
            )}
          </Card>

          <Card className="px-5 pb-2 pt-5">
            <h2 className={H2}>Expenses on {formatDate(closingDate)}</h2>
            {closingExpenses.length === 0 ? (
              <p className="py-3 text-sm text-slate-500 dark:text-slate-400">No expenses on this day.</p>
            ) : (
              <FactList>
                {closingExpenses.map((e) => (
                  <FactRow
                    key={e.id}
                    label={e.title}
                    hint={[e.category?.name, EXPENSE_PAYMENT_METHOD_LABELS[e.payment_method] ?? e.payment_method].filter(Boolean).join(" · ")}
                    value={formatCurrency(Number(e.amount))}
                  />
                ))}
              </FactList>
            )}
          </Card>
        </div>
      )}

      <DayDetailDialog date={selectedDay} transactions={dayTransactions} expenses={dayExpenses} onClose={() => setSelectedDay(null)} />
    </div>
  );
}

/** For example "12% more than last month". */
function changeText(pct: number, than: string) {
  if (pct === 0) return `Same as ${than}`;
  return `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"} than ${than}`;
}
