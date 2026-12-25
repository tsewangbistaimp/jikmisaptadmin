import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { MoreSection } from "@/components/ui/choice";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { NumberField, ToolHeader, SectionCard, Results, MoreInputs, YearChips, FIELD_GRID, type YearOption, Callout } from "../components/shared";
import { BuyVsRentChart } from "../components/charts";
import { type BuyVsRentInputs, compareBuyVsRent } from "../lib/calculations";
import { formatNPR, formatNPRShort } from "../lib/format";
import { cn } from "@/lib/utils";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildBuyVsRentReportContent } from "../reports/content/buyVsRentReport";

const REPORT_PERIOD_OPTIONS = [
  { value: "5", label: "5 Years" },
  { value: "10", label: "10 Years" },
  { value: "20", label: "20 Years" },
  { value: "custom", label: "Other" },
];

const DEFAULT_INPUTS: BuyVsRentInputs = {
  propertyPrice: 15_000_000,
  downPaymentPct: 20,
  annualRatePct: 10,
  termYears: 20,
  annualMaintenance: 30_000,
  propertyTaxAnnual: 15_000,
  insuranceAnnual: 8_000,
  annualAppreciationPct: 5,
  sellingCostsPct: 5,
  monthlyRent: 45_000,
  annualRentIncreasePct: 5,
  expectedInvestmentReturnPct: 8,
};

const MILESTONES = [5, 10, 20];

export default function BuyVsRentCalculator() {
  const [inputs, setInputs] = React.useState<BuyVsRentInputs>(DEFAULT_INPUTS);
  const set = <K extends keyof BuyVsRentInputs>(key: K, value: number) => setInputs((prev) => ({ ...prev, [key]: value }));

  const yearly = React.useMemo(() => compareBuyVsRent(inputs, 20), [inputs]);
  const chartRows = yearly.map((y) => ({ year: y.year, buyNet: y.buy.netPosition, rentNet: y.rent.netPosition }));
  const [year, setYear] = React.useState<YearOption>("5");
  const m = yearly.find((r) => r.year === Number(year));

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Buy or rent?"
        description="Which one leaves you with more money."
        actions={
          <GenerateReportButton
            buildContent={(period) => buildBuyVsRentReportContent(inputs, period ? Number(period) : 20)}
            periodOptions={REPORT_PERIOD_OPTIONS}
            defaultPeriod="20"
          />
        }
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="If you buy">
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
            <NumberField
              label="Down payment"
              value={inputs.downPaymentPct}
              min={0}
              max={100}
              step="0.1"
              onChange={(v) => set("downPaymentPct", v)}
              suffix="%"
            />
            <NumberField label="Interest a year" value={inputs.annualRatePct} min={0} step="0.1" onChange={(v) => set("annualRatePct", v)} suffix="%" />
            <NumberField label="Loan years" value={inputs.termYears} min={1} max={40} onChange={(v) => set("termYears", v)} suffix="yrs" />
          </div>
          <MoreInputs>
            <NumberField
              label="Price growth a year"
              value={inputs.annualAppreciationPct}
              step="0.1"
              onChange={(v) => set("annualAppreciationPct", v)}
              suffix="%"
            />
            <NumberField label="Repairs a year" value={inputs.annualMaintenance} min={0} onChange={(v) => set("annualMaintenance", v)} />
            <NumberField label="Property tax a year" value={inputs.propertyTaxAnnual} min={0} onChange={(v) => set("propertyTaxAnnual", v)} />
            <NumberField label="Insurance a year" value={inputs.insuranceAnnual} min={0} onChange={(v) => set("insuranceAnnual", v)} />
            <NumberField
              label="Cost of selling"
              value={inputs.sellingCostsPct}
              min={0}
              max={100}
              step="0.1"
              onChange={(v) => set("sellingCostsPct", v)}
              suffix="%"
            />
          </MoreInputs>
        </SectionCard>
        <SectionCard title="If you rent">
          <div className={FIELD_GRID}>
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
              label="Growth of savings"
              value={inputs.expectedInvestmentReturnPct}
              step="0.1"
              onChange={(v) => set("expectedInvestmentReturnPct", v)}
              suffix="%"
              hint="If you invest the money you did not spend on buying"
            />
          </MoreInputs>
        </SectionCard>
      </div>
      <YearChips value={year} onChange={setYear} />
      {m && (
        <>
          <Callout tone="success" title={`After ${m.year} years, ${m.difference >= 0 ? "buying" : "renting"} is better`}>
            You would have about <strong>{formatNPRShort(Math.abs(m.difference))}</strong> more. This is an estimate from the numbers above, not financial
            advice.
          </Callout>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Results title="Buy">
              <FactRow label="What you have at the end" value={formatNPRShort(m.buy.netPosition)} hint="After the cost of selling" strong />
              <FactRow label="Property value" value={formatNPRShort(m.buy.propertyValue)} />
              <FactRow label="Loan left" value={formatNPRShort(m.buy.remainingLoan)} />
              <FactRow label="Your part of the property" value={formatNPRShort(m.buy.ownerEquity)} />
              <FactRow label="Paid in total" value={formatNPRShort(m.buy.totalPaid)} />
              <FactRow label="Total costs" value={formatNPRShort(m.buy.totalCosts)} />
            </Results>
            <Results title="Rent">
              <FactRow label="What you have at the end" value={formatNPRShort(m.rent.netPosition)} strong />
              <FactRow label="Your savings" value={formatNPRShort(m.rent.investmentValue)} hint="The money you did not spend, invested" />
              <FactRow label="Rent paid in total" value={formatNPRShort(m.rent.totalRentPaid)} />
              <FactRow label="Total costs" value={formatNPRShort(m.rent.totalCosts)} />
            </Results>
          </div>
        </>
      )}
      <BuyVsRentChart rows={chartRows} />
      <Card>
        <MoreSection title="Every year" hint="Table of 20 years" className="border-0">
          <Table>
            <THead>
              <TR>
                <TH>Year</TH>
                <TH>Buy</TH>
                <TH>Rent</TH>
                <TH>Difference</TH>
              </TR>
            </THead>
            <TBody>
              {yearly.map((r) => (
                <TR key={r.year} className={cn(MILESTONES.includes(r.year) && "bg-brand-50/60 dark:bg-brand-500/10")}>
                  <TD className="font-medium text-slate-700 dark:text-slate-300">{r.year}</TD>
                  <TD>{formatNPRShort(r.buy.netPosition)}</TD>
                  <TD>{formatNPRShort(r.rent.netPosition)}</TD>
                  <TD className={r.difference >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
                    {formatNPRShort(r.difference)}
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
