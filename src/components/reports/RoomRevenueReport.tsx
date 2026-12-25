import * as React from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { Eye, ArrowLeftRight, BarChart3 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, Label, Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { ChartCard } from "@/components/ui/chart-card";
import { FactList, FactRow } from "@/components/ui/fact-row";
import { FilterChips, MoreSection } from "@/components/ui/choice";
import { ExpenseCategoryDonut } from "@/components/dashboard/DashboardWidgets";
import { DateRangeFilterBar, TrendLineChart } from "@/components/reports/ReportWidgets";
import { cn, formatCurrency, formatDate, nightsBetween, todayISO, addDaysISO } from "@/lib/utils";
import { getPresetRange, growthPct, type DateRangePreset } from "@/lib/report-helpers";
import { bookingStatusTone } from "@/lib/badge-tones";
import { BOOKING_STATUS_LABELS } from "@/lib/constants";
import { daysBetweenISO } from "@/lib/nepal-time";
import { bookingRevenue, countsForRevenue, isStay, paymentBadge } from "@/lib/money";
import type { Room, BookingStatus } from "@/lib/database.types";

// ---------------------------------------------------------------------------
// Room Revenue Report — a new analytics tab on the existing Reports page.
// Purely additive: reads the same `bookings`/`rooms` arrays Reports.tsx
// already fetches (with two extra selected columns — payment_status and the
// guest's name — widened onto that existing query), computes everything
// client-side, and writes nothing back to the database. No new tables, no
// new RPCs, no duplicated booking/payment records.
//
// Which bookings count, and for how much, is decided in src/lib/money.ts:
// a stay counts its total; a cancelled booking counts only the money still
// kept after refunds; an unconfirmed request counts nothing.
// ---------------------------------------------------------------------------

export interface RoomRevenueBooking {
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

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PALETTE = ["#c74e47", "#3f6fb0", "#7d8a24", "#c2508a", "#0a8fb5", "#b9770e", "#7b5bb5", "#159a6c", "#8e8e97", "#5c5c65"];

function daysInRange(from: string, to: string): number {
  return Math.max(1, daysBetweenISO(from, to) + 1);
}

interface RoomStat {
  room: Room;
  bookingCount: number;
  occupiedNights: number;
  revenue: number;
  avgPerBooking: number;
  avgPerNight: number;
  occupancyRate: number;
}

function computeRoomStats(bookings: RoomRevenueBooking[], rooms: Room[], from: string, to: string): RoomStat[] {
  const totalDays = daysInRange(from, to);
  return rooms.map((room) => {
    const roomBookings = bookings.filter((b) => b.room_id === room.id && countsForRevenue(b) && b.check_in >= from && b.check_in <= to);
    const bookingCount = roomBookings.length;
    const occupiedNights = roomBookings.reduce((s, b) => s + nightsBetween(b.check_in, b.check_out), 0);
    const revenue = roomBookings.reduce((s, b) => s + bookingRevenue(b), 0);
    return {
      room,
      bookingCount,
      occupiedNights,
      revenue,
      avgPerBooking: bookingCount > 0 ? revenue / bookingCount : 0,
      avgPerNight: occupiedNights > 0 ? revenue / occupiedNights : 0,
      occupancyRate: totalDays > 0 ? Math.min(100, Math.round((occupiedNights / totalDays) * 1000) / 10) : 0,
    };
  });
}

interface MonthlyRow {
  room: Room;
  months: number[];
  total: number;
}

function computeMonthlyMatrix(bookings: RoomRevenueBooking[], rooms: Room[], year: number): MonthlyRow[] {
  return rooms.map((room) => {
    const months = new Array(12).fill(0) as number[];
    for (const b of bookings) {
      if (b.room_id !== room.id) continue;
      if (!countsForRevenue(b)) continue;
      if (Number(b.check_in.slice(0, 4)) !== year) continue;
      months[Number(b.check_in.slice(5, 7)) - 1] += bookingRevenue(b);
    }
    return { room, months, total: months.reduce((s, m) => s + m, 0) };
  });
}

interface WeeklyRow {
  room: Room;
  weeks: number[];
}

function computeWeeklyRevenue(bookings: RoomRevenueBooking[], rooms: Room[], monthISO: string): WeeklyRow[] {
  return rooms.map((room) => {
    const weeks = new Array(5).fill(0) as number[];
    for (const b of bookings) {
      if (b.room_id !== room.id) continue;
      if (!countsForRevenue(b)) continue;
      if (b.check_in.slice(0, 7) !== monthISO) continue;
      const weekIdx = Math.min(4, Math.floor((Number(b.check_in.slice(8, 10)) - 1) / 7));
      weeks[weekIdx] += bookingRevenue(b);
    }
    return { room, weeks };
  });
}

interface DailyRow {
  room: Room;
  revenue: number;
  bookingCount: number;
  occupied: boolean;
}

function computeDailyRevenue(bookings: RoomRevenueBooking[], rooms: Room[], dateISO: string): DailyRow[] {
  return rooms.map((room) => {
    const dayBookings = bookings.filter((b) => b.room_id === room.id && countsForRevenue(b) && b.check_in === dateISO);
    const revenue = dayBookings.reduce((s, b) => s + bookingRevenue(b), 0);
    // Deliberately isStay() (not countsForRevenue) — a
    // cancelled booking has freed the room, so it should never show as
    // "occupied" here even though its retained payment still counts above.
    const occupied = bookings.some((b) => b.room_id === room.id && isStay(b) && b.check_in <= dateISO && b.check_out > dateISO);
    return { room, revenue, bookingCount: dayBookings.length, occupied };
  });
}

type ViewMode = "summary" | "monthly" | "weekly" | "daily";

export default function RoomRevenueReport({ bookings, rooms }: { bookings: RoomRevenueBooking[]; rooms: Room[] }) {
  const [view, setView] = React.useState<ViewMode>("summary");
  const [preset, setPreset] = React.useState<DateRangePreset>("month");
  const [customFrom, setCustomFrom] = React.useState("");
  const [customTo, setCustomTo] = React.useState("");
  const [year, setYear] = React.useState(() => Number(todayISO().slice(0, 4)));
  const [weekMonth, setWeekMonth] = React.useState(() => todayISO().slice(0, 7));
  const [dailyDate, setDailyDate] = React.useState(() => todayISO());
  const [compareRoomA, setCompareRoomA] = React.useState("");
  const [compareRoomB, setCompareRoomB] = React.useState("");
  const [drillDownRoomId, setDrillDownRoomId] = React.useState<string | null>(null);

  const range = getPresetRange(preset, { from: customFrom, to: customTo });

  const roomStats = React.useMemo(() => computeRoomStats(bookings, rooms, range.from, range.to), [bookings, rooms, range.from, range.to]);

  const totalRevenue = roomStats.reduce((s, r) => s + r.revenue, 0);
  const totalOccupiedNights = roomStats.reduce((s, r) => s + r.occupiedNights, 0);
  const totalDays = daysInRange(range.from, range.to);
  const overallOccupancyRate =
    rooms.length > 0 && totalDays > 0 ? Math.min(100, Math.round((totalOccupiedNights / (rooms.length * totalDays)) * 1000) / 10) : 0;

  const ranked = [...roomStats].sort((a, b) => b.revenue - a.revenue);
  const highestRevenue = ranked[0] as RoomStat | undefined;
  const lowestRevenue = ranked[ranked.length - 1] as RoomStat | undefined;
  const rankedByOccupancy = [...roomStats].sort((a, b) => b.occupancyRate - a.occupancyRate);
  const highestOccupancy = rankedByOccupancy[0] as RoomStat | undefined;
  const lowestOccupancy = rankedByOccupancy[rankedByOccupancy.length - 1] as RoomStat | undefined;

  const rangeDays = daysInRange(range.from, range.to);
  const prevTo = addDaysISO(range.from, -1);
  const prevFrom = addDaysISO(prevTo, -(rangeDays - 1));
  const prevStats = React.useMemo(() => computeRoomStats(bookings, rooms, prevFrom, prevTo), [bookings, rooms, prevFrom, prevTo]);
  const prevTotalRevenue = prevStats.reduce((s, r) => s + r.revenue, 0);
  const revenueGrowth = growthPct(totalRevenue, prevTotalRevenue);

  const monthlyMatrix = React.useMemo(() => computeMonthlyMatrix(bookings, rooms, year), [bookings, rooms, year]);
  const monthlyTrend = MONTH_LABELS.map((label, i) => ({
    label,
    total: monthlyMatrix.reduce((s, row) => s + row.months[i], 0),
  }));
  const monthlyChartData = MONTH_LABELS.map((label, i) => {
    const row: Record<string, string | number> = { month: label };
    for (const r of monthlyMatrix) row[r.room.room_number] = r.months[i];
    return row;
  });

  const weeklyRows = React.useMemo(() => computeWeeklyRevenue(bookings, rooms, weekMonth), [bookings, rooms, weekMonth]);
  const dailyRows = React.useMemo(() => computeDailyRevenue(bookings, rooms, dailyDate), [bookings, rooms, dailyDate]);

  const roomA = roomStats.find((r) => r.room.id === compareRoomA);
  const roomB = roomStats.find((r) => r.room.id === compareRoomB);

  const distributionData = ranked.filter((r) => r.revenue > 0).map((r) => ({ name: r.room.room_number, value: r.revenue }));
  const occupancyChartData = roomStats.map((r) => ({ label: r.room.room_number, total: r.occupancyRate }));

  const drillDownRoom = rooms.find((r) => r.id === drillDownRoomId) ?? null;
  const drillDownBookings = drillDownRoom
    ? bookings
        .filter((b) => b.room_id === drillDownRoom.id && countsForRevenue(b) && b.check_in >= range.from && b.check_in <= range.to)
        .sort((a, b) => (a.check_in < b.check_in ? 1 : -1))
    : [];

  return (
    <div className="space-y-5">
      <FilterChips
        label="How to show rooms"
        value={view}
        onChange={setView}
        options={[
          { value: "summary", label: "By room" },
          { value: "monthly", label: "Months" },
          { value: "weekly", label: "Weeks" },
          { value: "daily", label: "One day" },
        ]}
      />
      {view === "summary" && (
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
      )}

      {rooms.length === 0 ? (
        <EmptyState title="No rooms yet" description="Add rooms to start tracking room-by-room revenue." />
      ) : (
        <>
          {view === "summary" && (
            <div className="space-y-5">
              <Card className="px-5 py-2">
                <FactList>
                  <FactRow
                    label="All rooms together"
                    hint={`${formatCurrency(prevTotalRevenue)} in the same number of days before (${revenueGrowth >= 0 ? "+" : ""}${revenueGrowth}%)`}
                    value={formatCurrency(totalRevenue)}
                    strong
                  />
                  <FactRow label="How full" hint={`${formatDate(range.from)} to ${formatDate(range.to)}`} value={`${overallOccupancyRate}%`} />
                  <FactRow label="Earned most" hint={highestRevenue?.room.room_number} value={highestRevenue ? formatCurrency(highestRevenue.revenue) : "—"} />
                  <FactRow label="Earned least" hint={lowestRevenue?.room.room_number} value={lowestRevenue ? formatCurrency(lowestRevenue.revenue) : "—"} />
                  <FactRow label="Most full" hint={highestOccupancy?.room.room_number} value={highestOccupancy ? `${highestOccupancy.occupancyRate}%` : "—"} />
                  <FactRow label="Least full" hint={lowestOccupancy?.room.room_number} value={lowestOccupancy ? `${lowestOccupancy.occupancyRate}%` : "—"} />
                  <FactRow
                    label="Usual month for one room"
                    hint={`Average in ${year}`}
                    value={formatCurrency(rooms.length > 0 ? monthlyMatrix.reduce((s, r) => s + r.total, 0) / 12 / rooms.length : 0)}
                  />
                </FactList>
              </Card>

              {/* ---- Per-room cards ---- */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {roomStats.map((r) => (
                  <Card key={r.room.id} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-slate-100">{r.room.room_number}</p>
                        <p className="text-[13px] text-slate-500 dark:text-slate-400">{r.room.room_type}</p>
                      </div>
                      <p className="shrink-0 text-lg font-bold text-slate-900 dark:text-slate-100">{formatCurrency(r.revenue)}</p>
                    </div>
                    <p className="mt-2 text-[13px] text-slate-600 dark:text-slate-300">
                      {r.bookingCount} booking{r.bookingCount === 1 ? "" : "s"} · {r.occupiedNights} night{r.occupiedNights === 1 ? "" : "s"} ·{" "}
                      {r.occupancyRate}% full
                    </p>
                    {r.bookingCount > 0 && (
                      <p className="text-[13px] text-slate-500 dark:text-slate-400">
                        Average {formatCurrency(r.avgPerBooking)} a booking, {formatCurrency(r.avgPerNight)} a night
                      </p>
                    )}
                    <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => setDrillDownRoomId(r.room.id)}>
                      <Eye className="h-4 w-4" /> See bookings
                    </Button>
                  </Card>
                ))}
              </div>

              <Card>
                <MoreSection title="Compare two rooms" hint="Choose any two rooms" icon={ArrowLeftRight} className="border-0">
                  <div className="grid grid-cols-2 gap-3">
                    {(
                      [
                        ["First room", compareRoomA, setCompareRoomA],
                        ["Second room", compareRoomB, setCompareRoomB],
                      ] as const
                    ).map(([label, value, onChange]) => (
                      <div key={label}>
                        <Label>{label}</Label>
                        <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
                          <option value="">Choose</option>
                          {rooms.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.room_number}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ))}
                  </div>
                  {roomA && roomB && (
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <RoomCompareCard stat={roomA} />
                      <RoomCompareCard stat={roomB} />
                    </div>
                  )}
                </MoreSection>
              </Card>

              <Card>
                <MoreSection lazy title="Charts" hint="Months, rooms and how full" icon={BarChart3} className="border-0">
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <ChartCard title="Each room, each month" description={`${year}`}>
                      <div className="h-72 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={monthlyChartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#eaeaed" vertical={false} />
                            <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#63636b" }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v / 1000}k`} />
                            <Tooltip
                              formatter={(v) => formatCurrency(Number(v))}
                              contentStyle={{ borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 }}
                              labelStyle={{ fontWeight: 600, color: "#161618" }}
                            />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            {monthlyMatrix.map((r, i) => (
                              <Bar key={r.room.id} dataKey={r.room.room_number} fill={PALETTE[i % PALETTE.length]} radius={[3, 3, 0, 0]} />
                            ))}
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </ChartCard>

                    <ChartCard title="All rooms, each month" description={`${year}`}>
                      <TrendLineChart data={monthlyTrend} />
                    </ChartCard>

                    <ChartCard title="Share of each room" description={`${formatDate(range.from)} – ${formatDate(range.to)}`}>
                      {distributionData.length === 0 ? <EmptyState title="No revenue in this range" /> : <ExpenseCategoryDonut data={distributionData} />}
                    </ChartCard>

                    <ChartCard title="How full each room is" description={`${formatDate(range.from)} – ${formatDate(range.to)}`}>
                      <div className="h-64 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={occupancyChartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#eaeaed" vertical={false} />
                            <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#63636b" }} axisLine={false} tickLine={false} />
                            <YAxis
                              tick={{ fontSize: 11, fill: "#63636b" }}
                              axisLine={false}
                              tickLine={false}
                              tickFormatter={(v) => `${v}%`}
                              domain={[0, 100]}
                            />
                            <Tooltip
                              formatter={(v) => `${v}%`}
                              contentStyle={{ borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 }}
                              labelStyle={{ fontWeight: 600, color: "#161618" }}
                            />
                            <Bar dataKey="total" fill="#3f6fb0" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </ChartCard>
                  </div>
                </MoreSection>
              </Card>
            </div>
          )}

          {view === "monthly" && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Money each month</p>
                <div className="flex items-center gap-2">
                  <Label className="mb-0">Year</Label>
                  <Select value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="h-11 w-28 md:h-11">
                    {Array.from({ length: 5 }).map((_, i) => {
                      const y = Number(todayISO().slice(0, 4)) - i;
                      return (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      );
                    })}
                  </Select>
                </div>
              </div>
              <FactList className="px-4 md:hidden">
                {monthlyMatrix.map((row) => (
                  <FactRow
                    key={row.room.id}
                    label={row.room.room_number}
                    hint={
                      row.months
                        .map((m, i) => (m > 0 ? `${MONTH_LABELS[i]} ${formatCurrency(m)}` : ""))
                        .filter(Boolean)
                        .join(" · ") || "Nothing yet"
                    }
                    value={formatCurrency(row.total)}
                  />
                ))}
              </FactList>
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <THead>
                    <TR>
                      <TH>Room</TH>
                      {MONTH_LABELS.map((m) => (
                        <TH key={m}>{m}</TH>
                      ))}
                      <TH>Total</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {monthlyMatrix.map((row) => (
                      <TR key={row.room.id}>
                        <TD className="font-medium text-slate-900 dark:text-slate-100">{row.room.room_number}</TD>
                        {row.months.map((m, i) => (
                          <TD key={i}>{m > 0 ? formatCurrency(m) : "—"}</TD>
                        ))}
                        <TD className="font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(row.total)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </Card>
          )}

          {view === "weekly" && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Money each week</p>
                <Input type="month" value={weekMonth} onChange={(e) => setWeekMonth(e.target.value)} className="h-11 w-48 md:h-11" />
              </div>
              <FactList className="px-4 md:hidden">
                {weeklyRows.map((row) => (
                  <FactRow
                    key={row.room.id}
                    label={row.room.room_number}
                    hint={
                      row.weeks
                        .map((w, i) => (w > 0 ? `Week ${i + 1} ${formatCurrency(w)}` : ""))
                        .filter(Boolean)
                        .join(" · ") || "Nothing yet"
                    }
                    value={formatCurrency(row.weeks.reduce((s, w) => s + w, 0))}
                  />
                ))}
              </FactList>
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <THead>
                    <TR>
                      <TH>Room</TH>
                      <TH>Week 1</TH>
                      <TH>Week 2</TH>
                      <TH>Week 3</TH>
                      <TH>Week 4</TH>
                      <TH>Week 5</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {weeklyRows.map((row) => (
                      <TR key={row.room.id}>
                        <TD className="font-medium text-slate-900 dark:text-slate-100">{row.room.room_number}</TD>
                        {row.weeks.map((w, i) => (
                          <TD key={i}>{w > 0 ? formatCurrency(w) : "—"}</TD>
                        ))}
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </Card>
          )}

          {view === "daily" && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Money on one day</p>
                <Input type="date" value={dailyDate} onChange={(e) => setDailyDate(e.target.value)} className="h-11 w-48 md:h-11" />
              </div>
              <FactList className="px-4 md:hidden">
                {dailyRows.map((row) => (
                  <FactRow
                    key={row.room.id}
                    label={row.room.room_number}
                    hint={`${row.bookingCount} booking${row.bookingCount === 1 ? "" : "s"} · ${row.occupied ? "Guest in room" : "Room empty"}`}
                    value={formatCurrency(row.revenue)}
                  />
                ))}
              </FactList>
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <THead>
                    <TR>
                      <TH>Room</TH>
                      <TH>Revenue</TH>
                      <TH>Bookings</TH>
                      <TH>Guest in room</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {dailyRows.map((row) => (
                      <TR key={row.room.id}>
                        <TD className="font-medium text-slate-900 dark:text-slate-100">{row.room.room_number}</TD>
                        <TD>{row.revenue > 0 ? formatCurrency(row.revenue) : "—"}</TD>
                        <TD>{row.bookingCount}</TD>
                        <TD>
                          <Badge tone={row.occupied ? "green" : "slate"}>{row.occupied ? "Yes" : "No"}</Badge>
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </Card>
          )}
        </>
      )}

      {/* ---- Booking drill-down ---- */}
      <Dialog
        open={!!drillDownRoom}
        onClose={() => setDrillDownRoomId(null)}
        title={drillDownRoom?.room_number ?? ""}
        description="Bookings in the days you chose"
        className="max-w-2xl"
      >
        {drillDownBookings.length === 0 ? (
          <EmptyState title="No bookings in these days" />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {drillDownBookings.map((b) => (
              <li key={b.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 font-medium text-slate-900 dark:text-slate-100">{b.guest?.full_name ?? "—"}</p>
                  <p className="shrink-0 font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(bookingRevenue(b))}</p>
                </div>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">
                  {formatDate(b.check_in)} to {formatDate(b.check_out)} · {nightsBetween(b.check_in, b.check_out)} nights
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge tone={bookingStatusTone(b.booking_status as BookingStatus)}>{BOOKING_STATUS_LABELS[b.booking_status] ?? b.booking_status}</Badge>
                  <Badge tone={paymentBadge(b).tone}>{paymentBadge(b).label}</Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-400 dark:text-slate-500">{label}</p>
      <p className="font-semibold text-slate-800 dark:text-slate-200">{value}</p>
    </div>
  );
}

function RoomCompareCard({ stat }: { stat: RoomStat }) {
  return (
    <div className={cn("rounded-2xl border border-slate-100 p-4 dark:border-slate-800")}>
      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {stat.room.room_number} <span className="text-xs font-normal text-slate-400 dark:text-slate-500">· {stat.room.room_type}</span>
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <Metric label="Bookings" value={String(stat.bookingCount)} />
        <Metric label="Money" value={formatCurrency(stat.revenue)} />
        <Metric label="How full" value={`${stat.occupancyRate}%`} />
        <Metric label="Average a night" value={formatCurrency(stat.avgPerNight)} />
      </div>
    </div>
  );
}
