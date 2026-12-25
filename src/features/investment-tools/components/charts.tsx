// ============================================================================
// Real Estate Investment Tools — small recharts wrappers.
//
// Uses the "recharts" package already listed in package.json (already used
// by src/components/dashboard/DashboardWidgets.tsx and src/pages/Reports.tsx
// elsewhere in this app) — no new charting dependency added. Each chart here
// is rendered inside the existing ChartCard component (src/components/ui/chart-card.tsx)
// so it automatically gets the same "download as PNG" / "fullscreen" actions
// every other chart in the app already has, without any changes to that file.
// ============================================================================
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCard } from "@/components/ui/chart-card";
import { formatNPRShort } from "../lib/format";

const AXIS_TICK = { fontSize: 10, fill: "#63636b" };
const GRID_STROKE = "#eaeaed";
const TOOLTIP_STYLE = { borderRadius: 12, border: "1px solid #eaeaed", fontSize: 12 };
const BRAND = "#c74e47";
const TEAL = "#3f6fb0";
const AMBER = "#b9770e";

function compactAxis(v: number) {
  return formatNPRShort(v).replace("NPR ", "");
}

export function PrincipalVsInterestChart({ principal, interest }: { principal: number; interest: number }) {
  const data = [{ label: "Loan Breakdown", principal, interest }];
  return (
    <ChartCard title="Loan and interest" description="What you pay the bank in total">
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, left: 8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} horizontal={false} />
            <XAxis type="number" tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={compactAxis} />
            <YAxis type="category" dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} width={0} />
            <Tooltip formatter={(v) => formatNPRShort(Number(v))} contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="principal" name="Loan" stackId="a" fill={BRAND} radius={[4, 0, 0, 4]} />
            <Bar dataKey="interest" name="Interest" stackId="a" fill={AMBER} radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export function AppreciationLineChart({ series }: { series: { year: number; value: number }[] }) {
  return (
    <ChartCard title="Price each year">
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
            <XAxis dataKey="year" tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={(v) => `Yr ${v}`} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={compactAxis} />
            <Tooltip formatter={(v) => formatNPRShort(Number(v))} labelFormatter={(l) => `Year ${l}`} contentStyle={TOOLTIP_STYLE} />
            <Line type="monotone" dataKey="value" name="Property value" stroke={BRAND} strokeWidth={2.5} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export function ProjectionValueEquityChart({ rows }: { rows: { year: number; propertyValue: number; ownerEquity: number; loanBalance: number }[] }) {
  return (
    <ChartCard title="Value, loan and your part">
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
            <XAxis dataKey="year" tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={(v) => `Yr ${v}`} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={compactAxis} />
            <Tooltip formatter={(v) => formatNPRShort(Number(v))} labelFormatter={(l) => `Year ${l}`} contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line type="monotone" dataKey="propertyValue" name="Property value" stroke={BRAND} strokeWidth={2.5} dot={false} />
            <Line type="monotone" dataKey="ownerEquity" name="Your part" stroke={TEAL} strokeWidth={2.5} dot={false} />
            <Line type="monotone" dataKey="loanBalance" name="Loan left" stroke={AMBER} strokeWidth={2} dot={false} strokeDasharray="4 3" />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export function ProjectionRentalCashFlowChart({ rows }: { rows: { year: number; rentalIncome: number; netCashFlow: number }[] }) {
  return (
    <ChartCard title="Rent and money left each year">
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
            <XAxis dataKey="year" tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={(v) => `Yr ${v}`} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={compactAxis} />
            <Tooltip formatter={(v) => formatNPRShort(Number(v))} labelFormatter={(l) => `Year ${l}`} contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="rentalIncome" name="Rent" fill={TEAL} radius={[6, 6, 0, 0]} />
            <Bar dataKey="netCashFlow" name="Money left" fill={BRAND} radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export function BuyVsRentChart({ rows }: { rows: { year: number; buyNet: number; rentNet: number }[] }) {
  return (
    <ChartCard title="What you have, each year">
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
            <XAxis dataKey="year" tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={(v) => `Yr ${v}`} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={compactAxis} />
            <Tooltip formatter={(v) => formatNPRShort(Number(v))} labelFormatter={(l) => `Year ${l}`} contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line type="monotone" dataKey="buyNet" name="Buy" stroke={BRAND} strokeWidth={2.5} dot={false} />
            <Line type="monotone" dataKey="rentNet" name="Rent" stroke={TEAL} strokeWidth={2.5} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
