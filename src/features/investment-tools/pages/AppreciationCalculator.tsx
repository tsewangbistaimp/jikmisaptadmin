import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { FilterChips } from "@/components/ui/choice";
import { NumberField, ToolHeader, Results, SectionCard, FIELD_GRID } from "../components/shared";
import { AppreciationLineChart } from "../components/charts";
import { type AppreciationInputs, calcAppreciation } from "../lib/calculations";
import { formatNPR, formatNPRShort, formatPercent } from "../lib/format";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildAppreciationReportContent } from "../reports/content/appreciationReport";

const PERIOD_OPTIONS = ["1", "5", "10", "15", "20", "custom"] as const;
type PeriodOption = (typeof PERIOD_OPTIONS)[number];
const PERIOD_LABELS: Record<PeriodOption, string> = { "1": "1 year", "5": "5 years", "10": "10 years", "15": "15 years", "20": "20 years", custom: "Other" };

const DEFAULT_INPUTS: Omit<AppreciationInputs, "years"> = {
  currentValue: 15_000_000,
  annualAppreciationPct: 5,
};

export default function AppreciationCalculator() {
  const [base, setBase] = React.useState(DEFAULT_INPUTS);
  const [period, setPeriod] = React.useState<PeriodOption>("10");
  const [customYears, setCustomYears] = React.useState(10);

  const years = period === "custom" ? Math.max(0, customYears || 0) : Number(period);
  const results = React.useMemo(() => calcAppreciation({ ...base, years }), [base, years]);

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Future price"
        description="What a property could be worth later."
        actions={<GenerateReportButton buildContent={() => buildAppreciationReportContent(base.currentValue, base.annualAppreciationPct, years)} />}
      />

      <SectionCard title="Property">
        <div className={FIELD_GRID}>
          <NumberField
            label="Price today"
            value={base.currentValue}
            min={0}
            onChange={(v) => setBase((p) => ({ ...p, currentValue: v }))}
            hint={formatNPR(base.currentValue)}
          />
          <NumberField
            label="Growth a year"
            value={base.annualAppreciationPct}
            step="0.1"
            onChange={(v) => setBase((p) => ({ ...p, annualAppreciationPct: v }))}
            suffix="%"
          />
        </div>
        <div className="mt-4">
          <p className="mb-1.5 text-sm font-medium text-slate-700 dark:text-slate-300">After how many years?</p>
          <div className="flex flex-wrap items-center gap-3">
            <FilterChips
              inset
              label="How many years"
              options={PERIOD_OPTIONS.map((value) => ({ value, label: PERIOD_LABELS[value] }))}
              value={period}
              onChange={setPeriod}
            />
            {period === "custom" && (
              <input
                type="number"
                aria-label="Years"
                min={0}
                max={100}
                value={customYears}
                onChange={(e) => setCustomYears(e.target.value === "" ? 0 : Number(e.target.value))}
                className="h-11 w-24 rounded-2xl border border-slate-200 bg-white px-3 text-base text-slate-900 transition-colors focus:border-brand-600 focus:outline-none focus:inset-ring-1 focus:inset-ring-brand-600 md:text-[15px] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-brand-400 dark:focus:inset-ring-brand-400"
              />
            )}
          </div>
        </div>
      </SectionCard>

      <Results>
        <FactRow label="Future price" value={formatNPRShort(results.futureValue)} hint={`After ${years} ${years === 1 ? "year" : "years"}`} strong />
        <FactRow label="Price today" value={formatNPRShort(results.currentValue)} />
        <FactRow label="Growth" value={formatNPRShort(results.totalIncrease)} hint={formatPercent(results.percentIncrease)} tone="good" />
      </Results>

      <AppreciationLineChart series={results.series} />
    </div>
  );
}
