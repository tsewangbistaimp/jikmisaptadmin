import * as React from "react";
import { BarChart, Bar, Cell, Line, LineChart, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from "recharts";
import { FilterChips } from "@/components/ui/choice";
import { Input, Label, Select } from "@/components/ui/input";
import { formatCurrency } from "@/lib/utils";
import type { DateRangePreset } from "@/lib/report-helpers";

// ---------------------------------------------------------------------------
// Profit trend — bar chart colored green (profit) / red (loss) per bucket,
// matching the app's existing recharts styling conventions (see
// DashboardWidgets.tsx: dashed grid, muted axis ticks, rounded tooltip).
// ---------------------------------------------------------------------------
export function ProfitTrendChart({ data }: { data: { label: string; total: number }[] }) {
  return (
    <div className="h-56 w-full">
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
          <ReferenceLine y={0} stroke="#c2c2c9" />
          <Bar dataKey="total" name="Profit" radius={[4, 4, 4, 4]} animationDuration={700} animationEasing="ease-out">
            {data.map((d, i) => (
              <Cell key={i} fill={d.total >= 0 ? "#159a6c" : "#c01f45"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared date filter: one chip per range. "Choose dates" opens two date boxes.
// ---------------------------------------------------------------------------
const PRESETS: { value: DateRangePreset; label: string }[] = [
  { value: "month", label: "This month" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This week" },
  { value: "lastWeek", label: "Last week" },
  { value: "lastMonth", label: "Last month" },
  { value: "year", label: "This year" },
  { value: "all", label: "All" },
  { value: "custom", label: "Choose dates" },
];

export function DateRangeFilterBar({
  preset,
  onPresetChange,
  customFrom,
  customTo,
  onCustomChange,
}: {
  preset: DateRangePreset;
  onPresetChange: (p: DateRangePreset) => void;
  customFrom: string;
  customTo: string;
  onCustomChange: (from: string, to: string) => void;
}) {
  return (
    <div className="space-y-3">
      <FilterChips label="Which days" options={PRESETS} value={preset} onChange={onPresetChange} />
      {preset === "custom" && (
        <div className="grid max-w-md grid-cols-2 gap-3">
          <div>
            <Label htmlFor="report-from">From</Label>
            <Input id="report-from" type="date" value={customFrom} onChange={(e) => onCustomChange(e.target.value, customTo)} />
          </div>
          <div>
            <Label htmlFor="report-to">To</Label>
            <Input id="report-to" type="date" value={customTo} onChange={(e) => onCustomChange(customFrom, e.target.value)} />
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Generic single-series line chart — used by Yearly Analytics' profit
// trend line, styled to match ReservationsChart's line conventions.
// ---------------------------------------------------------------------------
export function TrendLineChart({ data, color = "#c74e47" }: { data: { label: string; total: number }[]; color?: string }) {
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eaeaed" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: "#63636b" }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v / 1000}k`} />
          <Tooltip
            formatter={(v) => formatCurrency(Number(v))}
            contentStyle={{ borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 }}
            labelStyle={{ fontWeight: 600, color: "#161618" }}
          />
          <ReferenceLine y={0} stroke="#c2c2c9" />
          <Line type="monotone" dataKey="total" name="Profit" stroke={color} strokeWidth={2.5} dot={{ r: 3 }} animationDuration={700} animationEasing="ease-out" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Advanced filters — Room / Guest / Payment Method / Expense Category. Kept
// separate from DateRangeFilterBar since these are optional narrowing
// filters (only the Ledger tab uses them today) rather than something every
// tab needs. Any option left as "all" is simply ignored by the caller.
// ---------------------------------------------------------------------------
export interface FilterOption {
  value: string;
  label: string;
}

export function AdvancedFiltersBar({
  rooms,
  guests,
  methods,
  categories,
  roomFilter,
  guestFilter,
  methodFilter,
  categoryFilter,
  onChange,
}: {
  rooms: FilterOption[];
  guests: FilterOption[];
  methods: FilterOption[];
  categories: FilterOption[];
  roomFilter: string;
  guestFilter: string;
  methodFilter: string;
  categoryFilter: string;
  onChange: (next: { room?: string; guest?: string; method?: string; category?: string }) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select aria-label="Room" value={roomFilter} onChange={(e) => onChange({ room: e.target.value })}>
        <option value="all">All rooms</option>
        {rooms.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </Select>
      <Select aria-label="Guest" value={guestFilter} onChange={(e) => onChange({ guest: e.target.value })}>
        <option value="all">All guests</option>
        {guests.map((g) => (
          <option key={g.value} value={g.value}>
            {g.label}
          </option>
        ))}
      </Select>
      <Select aria-label="How it was paid" value={methodFilter} onChange={(e) => onChange({ method: e.target.value })}>
        <option value="all">All ways to pay</option>
        {methods.map((m) => (
          <option key={m.value} value={m.value}>
            {m.label}
          </option>
        ))}
      </Select>
      <Select aria-label="Expense category" value={categoryFilter} onChange={(e) => onChange({ category: e.target.value })}>
        <option value="all">All expense categories</option>
        {categories.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </Select>
    </div>
  );
}
