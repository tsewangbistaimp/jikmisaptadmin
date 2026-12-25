import * as React from "react";
import { motion } from "framer-motion";
import {
  AreaChart,
  Area,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  RadialBarChart,
  RadialBar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { AnimatedNumber, DelayedFadeIn } from "@/components/ui/animated-number";
import { cn, formatCurrency } from "@/lib/utils";
import { DURATION, EASE_OUT, fadeUp, staggerContainer, staggerItem } from "@/lib/motion";

// ---------------------------------------------------------------------------
// Stat card with optional trend + sparkline — card with a tinted
// icon circle,
// bold value, plain colored trend text with arrow.
// ---------------------------------------------------------------------------
const TONE_MAP = {
  brand: { ring: "bg-brand-600/12 text-brand-600 dark:bg-brand-400/12 dark:text-brand-400", stroke: "#c74e47" },
  green: { ring: "bg-green-50 text-green-700", stroke: "#159a6c" },
  amber: { ring: "bg-amber-50 text-amber-700", stroke: "#b9770e" },
  rose: { ring: "bg-red-50 text-red-700", stroke: "#c01f45" },
  sky: { ring: "bg-blue-50 text-blue-700", stroke: "#3f6fb0" },
} as const;

export function StatCard({
  label,
  value,
  numeric,
  format,
  icon,
  tone,
  trend,
  trendLabel = "this week",
  subtext,
  sparkline,
}: {
  label: string;
  value: React.ReactNode;
  /** When provided, the number animates 0 → numeric on mount/update instead of showing `value` statically. */
  numeric?: number;
  format?: (n: number) => string;
  icon: React.ReactNode;
  tone: keyof typeof TONE_MAP;
  trend?: number;
  /** Text shown after the trend percentage, e.g. "this week" (default), "vs last month", "vs last year". */
  trendLabel?: string;
  subtext?: string;
  sparkline?: { label: string; count: number }[];
}) {
  const colors = TONE_MAP[tone];
  return (
    <motion.div variants={fadeUp} initial="initial" animate="animate" className="stat-tile rounded-3xl border border-transparent bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
      <div className="flex flex-col-reverse items-start gap-4">
        <p className="min-w-0 text-xl font-bold tracking-[-0.035em] text-slate-900 dark:text-slate-100 2xl:text-2xl">
          {numeric !== undefined ? <AnimatedNumber value={numeric} format={format} /> : value}
        </p>
        <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full", colors.ring)}>{icon}</div>
      </div>
      <p className="mt-1 text-sm font-medium text-slate-500 dark:text-slate-400">{label}</p>
      {subtext && <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{subtext}</p>}
      {trend !== undefined && (
        <DelayedFadeIn>
          <span className={cn("mt-2 inline-flex items-center gap-0.5 text-xs font-semibold", trend >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
            {trend >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {Math.abs(trend)}% <span className="font-normal text-slate-400 dark:text-slate-500">{trendLabel}</span>
          </span>
        </DelayedFadeIn>
      )}
      {sparkline && sparkline.length > 1 && (
        <div className="mt-2 h-8">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={sparkline} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={`spark-${tone}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={colors.stroke} stopOpacity={0.45} />
                  <stop offset="100%" stopColor={colors.stroke} stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area type="monotone" dataKey="count" stroke={colors.stroke} strokeWidth={2} fill={`url(#spark-${tone})`} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Solid "wallet card" stat — for headline money figures (e.g.
// spend today / this month / this year), matching the reference dashboard's
// Main Balance cards.
// ---------------------------------------------------------------------------
const GRADIENT_TONE_CLASS = {
  green: "gradient-card-green",
  blue: "gradient-card-blue",
  purple: "gradient-card-purple",
  orange: "gradient-card-orange",
} as const;

export function GradientStatCard({
  label,
  value,
  numeric,
  format,
  icon,
  tone,
  subtext,
}: {
  label: string;
  value: React.ReactNode;
  numeric?: number;
  format?: (n: number) => string;
  icon: React.ReactNode;
  tone: keyof typeof GRADIENT_TONE_CLASS;
  subtext?: string;
}) {
  return (
    <motion.div
      variants={fadeUp}
      initial="initial"
      animate="animate"
      whileHover={{ y: -2 }}
      transition={{ duration: DURATION.fast, ease: EASE_OUT }}
      className={cn("gradient-card rounded-3xl p-5", GRADIENT_TONE_CLASS[tone])}
    >
      <div className="relative z-10 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-white">{label}</p>
          <p className="mt-1 truncate text-[28px] font-bold tracking-[-0.035em] text-white">
            {numeric !== undefined ? <AnimatedNumber value={numeric} format={format} /> : value}
          </p>
          {subtext && <p className="mt-1 text-xs text-white">{subtext}</p>}
        </div>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 text-white">{icon}</div>
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Booking status donut
// ---------------------------------------------------------------------------
const STATUS_COLORS: Record<string, string> = {
  Confirmed: "#3f6fb0",
  "Checked In": "#159a6c",
  "Checked Out": "#8e8e97",
  Cancelled: "#c01f45",
};

export function BookingStatusDonut({ data }: { data: { name: string; value: number }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col 2xl:flex-row">
      <div className="relative h-40 w-40 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius={52}
              outerRadius={72}
              paddingAngle={3}
              strokeWidth={0}
              animationDuration={700}
              animationEasing="ease-out"
            >
              {data.map((d) => (
                <Cell key={d.name} fill={STATUS_COLORS[d.name] ?? "#c2c2c9"} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <p className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">{total}</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">Total</p>
        </div>
      </div>
      <motion.div variants={staggerContainer(40)} initial="initial" animate="animate" className="w-full space-y-2">
        {data.map((d) => (
          <motion.div key={d.name} variants={staggerItem} className="flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: STATUS_COLORS[d.name] ?? "#c2c2c9" }} />
              <span className="text-slate-600 dark:text-slate-400">{d.name}</span>
            </div>
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {total > 0 ? Math.round((d.value / total) * 100) : 0}% ({d.value})
            </span>
          </motion.div>
        ))}
      </motion.div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reservations analytics line chart
// ---------------------------------------------------------------------------
export function ReservationsChart({ data }: { data: { label: string; bookings: number; checkIns: number }[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eaeaed" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip
            contentStyle={{ borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 }}
            labelStyle={{ fontWeight: 600, color: "#161618" }}
          />
          <Line
            type="monotone"
            dataKey="bookings"
            name="Bookings"
            stroke="#c74e47"
            strokeWidth={2}
            dot={false}
            animationDuration={700}
            animationEasing="ease-out"
          />
          <Line
            type="monotone"
            dataKey="checkIns"
            name="Check Ins"
            stroke="#3f6fb0"
            strokeWidth={2}
            dot={false}
            animationDuration={700}
            animationEasing="ease-out"
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Occupancy radial gauge
// ---------------------------------------------------------------------------
export function OccupancyGauge({ occupied, total }: { occupied: number; total: number }) {
  const pct = total > 0 ? Math.round((occupied / total) * 100) : 0;
  const data = [{ name: "occupancy", value: pct, fill: "#c74e47" }];
  return (
    <div className="flex flex-col items-center">
      <div className="relative h-44 w-44">
        <ResponsiveContainer width="100%" height="100%">
          <RadialBarChart cx="50%" cy="50%" innerRadius="72%" outerRadius="100%" barSize={14} data={data} startAngle={90} endAngle={-270}>
            <RadialBar dataKey="value" cornerRadius={20} background={{ fill: "#eaeaed" }} animationDuration={800} animationEasing="ease-out" />
          </RadialBarChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <p className="text-[34px] font-bold tracking-[-0.035em] text-slate-900 dark:text-slate-100">{pct}%</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">Occupied</p>
        </div>
      </div>
      <div className="mt-3 flex gap-6 text-center">
        <div>
          <p className="text-lg tracking-[-0.02em] font-bold text-slate-900 dark:text-slate-100">{occupied}</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">Occupied Rooms</p>
        </div>
        <div>
          <p className="text-lg tracking-[-0.02em] font-bold text-slate-900 dark:text-slate-100">{total - occupied}</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">Available Rooms</p>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small side-by-side percentage donuts (e.g. today's Check In vs Check Out split)
// ---------------------------------------------------------------------------
export function MiniPercentDonut({ label, pct, color }: { label: string; pct: number; color: string }) {
  const data = [{ name: label, value: pct, fill: color }];
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative h-24 w-24">
        <ResponsiveContainer width="100%" height="100%">
          <RadialBarChart cx="50%" cy="50%" innerRadius="72%" outerRadius="100%" barSize={9} data={data} startAngle={90} endAngle={-270}>
            <RadialBar dataKey="value" cornerRadius={20} background={{ fill: "#eaeaed" }} animationDuration={800} animationEasing="ease-out" />
          </RadialBarChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">{pct}%</p>
        </div>
      </div>
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Revenue bar chart
// ---------------------------------------------------------------------------
export function RevenueBarChart({ data }: { data: { label: string; total: number }[] }) {
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eaeaed" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#63636b" }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v / 1000}k`} />
          <Tooltip
            formatter={(v) => formatCurrency(Number(v))}
            contentStyle={{ borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 }}
            labelStyle={{ fontWeight: 600, color: "#161618" }}
          />
          <Bar dataKey="total" fill="#c74e47" radius={[6, 6, 0, 0]} animationDuration={700} animationEasing="ease-out" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Monthly Income vs Expenses — grouped bar chart
// ---------------------------------------------------------------------------
export function IncomeVsExpenseChart({
  data,
  height = "h-56",
  showLegend = true,
}: {
  data: { label: string; income: number; expenses: number }[];
  height?: string;
  showLegend?: boolean;
}) {
  return (
    <div className={cn("w-full", height)}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eaeaed" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#63636b" }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v / 1000}k`} />
          <Tooltip
            formatter={(v) => formatCurrency(Number(v))}
            contentStyle={{ borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 }}
            labelStyle={{ fontWeight: 600, color: "#161618" }}
          />
          <Bar maxBarSize={40} dataKey="income" name="Income" fill="#159a6c" radius={[6, 6, 0, 0]} animationDuration={700} animationEasing="ease-out" />
          <Bar maxBarSize={40} dataKey="expenses" name="Expenses" fill="#c01f45" radius={[6, 6, 0, 0]} animationDuration={700} animationEasing="ease-out" animationBegin={100} />
        </BarChart>
      </ResponsiveContainer>
      {showLegend && (
        <div className="mt-2 flex items-center justify-center gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-green-500" /> Income
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Expenses
          </span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Monthly expense trend — area chart
// ---------------------------------------------------------------------------
export function ExpenseTrendChart({ data }: { data: { label: string; total: number }[] }) {
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <defs>
            <linearGradient id="expense-trend" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c01f45" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#c01f45" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#eaeaed" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#63636b" }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v / 1000}k`} />
          <Tooltip
            formatter={(v) => formatCurrency(Number(v))}
            contentStyle={{ borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 }}
            labelStyle={{ fontWeight: 600, color: "#161618" }}
          />
          <Area
            type="monotone"
            dataKey="total"
            name="Expenses"
            stroke="#c01f45"
            strokeWidth={2}
            fill="url(#expense-trend)"
            animationDuration={700}
            animationEasing="ease-out"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Expense category breakdown — donut, generic palette (category names vary
// since admins can add custom categories, unlike the fixed booking statuses)
// ---------------------------------------------------------------------------
const CATEGORY_PALETTE = ["#c74e47", "#3f6fb0", "#7d8a24", "#c2508a", "#0a8fb5", "#b9770e", "#7b5bb5", "#159a6c", "#8e8e97", "#5c5c65"];

export function ExpenseCategoryDonut({ data }: { data: { name: string; value: number }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative h-40 w-40 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius={52}
              outerRadius={72}
              paddingAngle={3}
              strokeWidth={0}
              animationDuration={700}
              animationEasing="ease-out"
            >
              {data.map((d, i) => (
                <Cell key={d.name} fill={CATEGORY_PALETTE[i % CATEGORY_PALETTE.length]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(total)}</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">Total</p>
        </div>
      </div>
      <motion.div variants={staggerContainer(40)} initial="initial" animate="animate" className="w-full space-y-2 max-h-40 overflow-y-auto scrollbar-thin pr-1">
        {data.map((d, i) => (
          <motion.div key={d.name} variants={staggerItem} className="flex items-center justify-between text-sm">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: CATEGORY_PALETTE[i % CATEGORY_PALETTE.length] }} />
              <span className="truncate text-slate-600 dark:text-slate-400">{d.name}</span>
            </div>
            <span className="shrink-0 font-medium text-slate-800 dark:text-slate-200">
              {total > 0 ? Math.round((d.value / total) * 100) : 0}%
            </span>
          </motion.div>
        ))}
      </motion.div>
    </div>
  );
}
