import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { MoreSection } from "@/components/ui/choice";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { NumberField, ToolHeader, Results, SectionCard, MoreInputs, YearChips, FIELD_GRID, type YearOption } from "../components/shared";
import { ProjectionValueEquityChart, ProjectionRentalCashFlowChart } from "../components/charts";
import { type ProjectionInputs, buildProjection } from "../lib/calculations";
import { formatNPR, formatNPRShort } from "../lib/format";
import { cn } from "@/lib/utils";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildProjectionReportContent } from "../reports/content/projectionReport";

const REPORT_PERIOD_OPTIONS = [
  { value: "5", label: "5 Years" },
  { value: "10", label: "10 Years" },
  { value: "20", label: "20 Years" },
  { value: "custom", label: "Other" },
];

const DEFAULT_INPUTS: ProjectionInputs = {
  propertyPrice: 15_000_000,
  downPaymentPct: 20,
  annualRatePct: 10,
  termYears: 20,
  monthlyRent: 55_000,
  annualRentIncreasePct: 3,
  annualAppreciationPct: 5,
  annualExpenses: 60_000,
  vacancyRatePct: 5,
};

const MILESTONES = [5, 10, 20];

export default function ProjectionCalculator() {
  const [inputs, setInputs] = React.useState<ProjectionInputs>(DEFAULT_INPUTS);
  const set = <K extends keyof ProjectionInputs>(key: K, value: number) => setInputs((prev) => ({ ...prev, [key]: value }));

  const rows = React.useMemo(() => buildProjection(inputs, 20), [inputs]);
  const [year, setYear] = React.useState<YearOption>("5");
  const row = rows.find((r) => r.year === Number(year));

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Next 5, 10 and 20 years"
        description="How a property and its loan can grow over time."
        actions={
          <GenerateReportButton
            buildContent={(period) => buildProjectionReportContent(inputs, period ? Number(period) : 20)}
            periodOptions={REPORT_PERIOD_OPTIONS}
            defaultPeriod="20"
          />
        }
      />
      <SectionCard title="Property and rent">
        <div className={FIELD_GRID}>
          <div className="col-span-2">
            <NumberField
              label="Property price"
              value={inputs.propertyPrice}
              min={0}
              onChange={(v) => set("propertyPrice", v)}
              hint={formatNPR(inputs.propertyPrice)}
            />
          </div>
          <NumberField label="Down payment" value={inputs.downPaymentPct} min={0} max={100} step="0.1" onChange={(v) => set("downPaymentPct", v)} suffix="%" />
          <NumberField label="Interest a year" value={inputs.annualRatePct} min={0} step="0.1" onChange={(v) => set("annualRatePct", v)} suffix="%" />
          <NumberField label="Loan years" value={inputs.termYears} min={1} max={40} onChange={(v) => set("termYears", v)} suffix="yrs" />
          <NumberField
            label="Rent each month"
            value={inputs.monthlyRent}
            min={0}
            onChange={(v) => set("monthlyRent", v)}
            hint={formatNPR(inputs.monthlyRent)}
          />
        </div>
        <MoreInputs>
          <NumberField
            label="Rent growth a year"
            value={inputs.annualRentIncreasePct}
            step="0.1"
            onChange={(v) => set("annualRentIncreasePct", v)}
            suffix="%"
          />
          <NumberField
            label="Price growth a year"
            value={inputs.annualAppreciationPct}
            step="0.1"
            onChange={(v) => set("annualAppreciationPct", v)}
            suffix="%"
          />
          <NumberField
            label="Costs each year"
            value={inputs.annualExpenses}
            min={0}
            onChange={(v) => set("annualExpenses", v)}
            hint={formatNPR(inputs.annualExpenses)}
          />
          <NumberField label="Time empty" value={inputs.vacancyRatePct} min={0} max={100} step="0.1" onChange={(v) => set("vacancyRatePct", v)} suffix="%" />
        </MoreInputs>
      </SectionCard>
      <YearChips value={year} onChange={setYear} />
      {row && (
        <Results title={`After ${row.year} years`}>
          <FactRow label="Your part of the property" value={formatNPRShort(row.ownerEquity)} hint="Value minus the loan left" strong />
          <FactRow label="Property value" value={formatNPRShort(row.propertyValue)} />
          <FactRow label="Loan left" value={formatNPRShort(row.loanBalance)} />
          <FactRow label="Loan paid back" value={formatNPRShort(row.cumulativePrincipalPaid)} />
          <FactRow label="Rent received in total" value={formatNPRShort(row.cumulativeRentalIncome)} />
          <FactRow
            label="Money left in total"
            value={formatNPRShort(row.cumulativeCashFlow)}
            hint="After costs and loan payments"
            tone={row.cumulativeCashFlow >= 0 ? "good" : "bad"}
          />
          <FactRow label="Money left in that year" value={formatNPRShort(row.netCashFlow)} />
          <FactRow label="Total return" value={formatNPRShort(row.cumulativeReturn)} tone={row.cumulativeReturn >= 0 ? "good" : "bad"} />
        </Results>
      )}
      <ProjectionValueEquityChart rows={rows} />
      <ProjectionRentalCashFlowChart rows={rows} />
      <Card>
        <MoreSection title="Every year" hint="Table of 20 years" className="border-0">
          <Table>
            <THead>
              <TR>
                <TH>Year</TH>
                <TH>Property value</TH>
                <TH>Loan left</TH>
                <TH>Your part</TH>
                <TH>Rent</TH>
                <TH>Money left</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.year} className={cn(MILESTONES.includes(r.year) && "bg-brand-50/60 dark:bg-brand-500/10")}>
                  <TD className="font-medium text-slate-700 dark:text-slate-300">{r.year}</TD>
                  <TD>{formatNPRShort(r.propertyValue)}</TD>
                  <TD>{formatNPRShort(r.loanBalance)}</TD>
                  <TD>{formatNPRShort(r.ownerEquity)}</TD>
                  <TD>{formatNPRShort(r.rentalIncome)}</TD>
                  <TD className={r.netCashFlow >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
                    {formatNPRShort(r.netCashFlow)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </MoreSection>
      </Card>
    </div>
  );
}
