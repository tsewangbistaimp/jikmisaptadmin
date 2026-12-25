import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { NumberField, SelectField, ToolHeader, MoreInputs, FIELD_GRID, Button } from "../components/shared";
import { type ComparisonPropertyInput, type PropertyType, compareProperties } from "../lib/calculations";
import { formatNPR, formatNPRShort, formatPercent } from "../lib/format";
import { cn } from "@/lib/utils";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildComparisonReportContent } from "../reports/content/comparisonReport";

const TYPE_OPTIONS: { value: PropertyType; label: string }[] = [
  { value: "apartment", label: "Apartment" },
  { value: "house", label: "House" },
  { value: "commercial", label: "Commercial" },
  { value: "other", label: "Other" },
];

let nextId = 1;
function makeProperty(name: string): ComparisonPropertyInput {
  nextId += 1;
  return {
    id: `prop-${nextId}-${Date.now()}`,
    name,
    type: "apartment",
    price: 15_000_000,
    downPaymentPct: 20,
    annualRatePct: 10,
    termYears: 20,
    monthlyRent: 50_000,
    monthlyExpenses: 3_000,
    annualAppreciationPct: 5,
    vacancyRatePct: 5,
  };
}

export default function PropertyComparison() {
  const [properties, setProperties] = React.useState<ComparisonPropertyInput[]>([makeProperty("Property A"), makeProperty("Property B")]);

  const updateProperty = <K extends keyof ComparisonPropertyInput>(id: string, key: K, value: ComparisonPropertyInput[K]) => {
    setProperties((prev) => prev.map((p) => (p.id === id ? { ...p, [key]: value } : p)));
  };

  const addProperty = () => {
    if (properties.length >= 5) return;
    setProperties((prev) => [...prev, makeProperty(`Property ${String.fromCharCode(65 + prev.length)}`)]);
  };

  const removeProperty = (id: string) => {
    if (properties.length <= 2) return;
    setProperties((prev) => prev.filter((p) => p.id !== id));
  };

  const results = React.useMemo(() => compareProperties(properties), [properties]);

  const bestIndex = (values: number[], mode: "min" | "max"): number => {
    // No winner when every property has the same number.
    if (values.length === 0 || values.every((v) => v === values[0])) return -1;
    let idx = 0;
    for (let i = 1; i < values.length; i++) {
      if (mode === "min" ? values[i] < values[idx] : values[i] > values[idx]) idx = i;
    }
    return idx;
  };

  const rows: { label: string; mode: "min" | "max"; format: (v: number) => string; values: number[] }[] = [
    { label: "Price", mode: "min", format: formatNPR, values: results.map((r) => r.price) },
    { label: "Down payment", mode: "min", format: formatNPR, values: results.map((r) => r.downPayment) },
    { label: "Loan", mode: "min", format: formatNPR, values: results.map((r) => r.loanAmount) },
    { label: "Loan payment a month", mode: "min", format: formatNPR, values: results.map((r) => r.monthlyEMI) },
    { label: "All interest", mode: "min", format: formatNPR, values: results.map((r) => r.totalInterestFullTerm) },
    { label: "Rent a month", mode: "max", format: formatNPR, values: results.map((r) => r.monthlyRent) },
    { label: "Rent a year", mode: "max", format: formatNPR, values: results.map((r) => r.annualRent) },
    { label: "Rent compared with price", mode: "max", format: (v) => formatPercent(v), values: results.map((r) => r.rentalYieldPct) },
    { label: "Money left a month", mode: "max", format: formatNPR, values: results.map((r) => r.monthlyCashFlow) },
    { label: "Value after 5 years", mode: "max", format: formatNPR, values: results.map((r) => r.value5yr) },
    { label: "Value after 10 years", mode: "max", format: formatNPR, values: results.map((r) => r.value10yr) },
    { label: "Loan left after 5 years", mode: "min", format: formatNPR, values: results.map((r) => r.remainingLoan5yr) },
    { label: "Loan left after 10 years", mode: "min", format: formatNPR, values: results.map((r) => r.remainingLoan10yr) },
    { label: "Your part after 5 years", mode: "max", format: formatNPR, values: results.map((r) => r.equity5yr) },
    { label: "Your part after 10 years", mode: "max", format: formatNPR, values: results.map((r) => r.equity10yr) },
    { label: "Rent in 10 years", mode: "max", format: formatNPR, values: results.map((r) => r.totalRentalIncome10yr) },
    { label: "Costs in 10 years", mode: "min", format: formatNPR, values: results.map((r) => r.totalExpenses10yr) },
    { label: "Return in 10 years", mode: "max", format: formatNPR, values: results.map((r) => r.estimatedReturn10yr) },
  ];

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Compare properties"
        description="Put 2 to 5 properties next to each other."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={addProperty} disabled={properties.length >= 5}>
              <Plus className="h-4 w-4" />
              Add property
            </Button>
            <GenerateReportButton buildContent={() => buildComparisonReportContent(results)} />
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {properties.map((p) => (
          <Card key={p.id}>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <input
                  value={p.name}
                  onChange={(e) => updateProperty(p.id, "name", e.target.value)}
                  className="w-full rounded-lg border border-transparent bg-transparent h-11 px-1 text-lg font-bold text-slate-900 focus:border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-400 dark:text-slate-100 dark:focus:border-slate-700 dark:focus:bg-slate-900"
                  placeholder="Property name"
                  aria-label="Property name"
                />
                {properties.length > 2 && (
                  <button
                    type="button"
                    onClick={() => removeProperty(p.id)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-400 dark:text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:text-red-400 dark:hover:bg-red-500/10"
                    aria-label={`Remove ${p.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className={FIELD_GRID}>
                <div className="col-span-2">
                  <NumberField label="Price" value={p.price} min={0} onChange={(v) => updateProperty(p.id, "price", v)} hint={formatNPRShort(p.price)} />
                </div>
                <NumberField label="Rent each month" value={p.monthlyRent} min={0} onChange={(v) => updateProperty(p.id, "monthlyRent", v)} />
                <NumberField label="Costs each month" value={p.monthlyExpenses} min={0} onChange={(v) => updateProperty(p.id, "monthlyExpenses", v)} />
              </div>
              <MoreInputs>
                <SelectField label="Type" value={p.type} onChange={(v) => updateProperty(p.id, "type", v)} options={TYPE_OPTIONS} />
                <NumberField
                  label="Down payment"
                  value={p.downPaymentPct}
                  min={0}
                  max={100}
                  onChange={(v) => updateProperty(p.id, "downPaymentPct", v)}
                  suffix="%"
                />
                <NumberField
                  label="Interest a year"
                  value={p.annualRatePct}
                  min={0}
                  step="0.1"
                  onChange={(v) => updateProperty(p.id, "annualRatePct", v)}
                  suffix="%"
                />
                <NumberField label="Loan years" value={p.termYears} min={1} max={40} onChange={(v) => updateProperty(p.id, "termYears", v)} suffix="yrs" />
                <NumberField
                  label="Time empty"
                  value={p.vacancyRatePct}
                  min={0}
                  max={100}
                  onChange={(v) => updateProperty(p.id, "vacancyRatePct", v)}
                  suffix="%"
                />
                <NumberField
                  label="Price growth"
                  value={p.annualAppreciationPct}
                  step="0.1"
                  onChange={(v) => updateProperty(p.id, "annualAppreciationPct", v)}
                  suffix="%"
                />
              </MoreInputs>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          {/* A phone is too narrow for a column per property. */}
          <ul className="divide-y divide-slate-100 px-5 py-2 md:hidden dark:divide-slate-800">
            {rows.map((row) => {
              const best = bestIndex(row.values, row.mode);
              return (
                <li key={row.label} className="py-3">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{row.label}</p>
                  <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-2">
                    {row.values.map((v, i) => (
                      <div key={results[i]?.id ?? i}>
                        <p className="truncate text-[13px] text-slate-500 dark:text-slate-400">{results[i]?.name}</p>
                        <p
                          className={cn("text-[15px]", i === best ? "font-semibold text-green-700 dark:text-green-400" : "text-slate-900 dark:text-slate-100")}
                        >
                          {row.format(v)}
                          {i === best && " · Best"}
                        </p>
                      </div>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH></TH>
                  {results.map((r) => (
                    <TH key={r.id}>{r.name}</TH>
                  ))}
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => {
                  const best = bestIndex(row.values, row.mode);
                  return (
                    <TR key={row.label}>
                      <TD className="font-medium text-slate-700 dark:text-slate-300">{row.label}</TD>
                      {row.values.map((v, i) => (
                        <TD key={results[i]?.id ?? i} className={cn(i === best && "font-semibold text-green-700 dark:text-green-400")}>
                          {row.format(v)}
                          {i === best && <span className="ml-1.5 text-[10px] font-semibold text-green-600 dark:text-green-400">Best</span>}
                        </TD>
                      ))}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <p className="px-1 text-sm text-slate-500 dark:text-slate-400">&quot;Best&quot; is only the best number in that line, not advice.</p>
    </div>
  );
}
