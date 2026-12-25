import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { NumberField, ToolHeader, Results, SectionCard, MoreInputs, FIELD_GRID } from "../components/shared";
import { type CashFlowInputs, calcRentalCashFlow } from "../lib/calculations";
import { formatNPR, formatPercent } from "../lib/format";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildCashFlowReportContent } from "../reports/content/cashFlowReport";

const DEFAULT_INPUTS: CashFlowInputs = {
  monthlyRent: 55_000,
  vacancyRatePct: 5,
  emi: 18_000,
  propertyTaxMonthly: 1_200,
  insuranceMonthly: 600,
  maintenanceMonthly: 2_000,
  managementMonthly: 3_000,
  utilitiesMonthly: 1_500,
  otherExpensesMonthly: 0,
  cashInvested: 0,
};

export default function RentalCashFlowCalculator() {
  const [inputs, setInputs] = React.useState<CashFlowInputs>(DEFAULT_INPUTS);
  const set = <K extends keyof CashFlowInputs>(key: K, value: number) => setInputs((prev) => ({ ...prev, [key]: value }));

  const results = React.useMemo(() => calcRentalCashFlow(inputs), [inputs]);

  const breakdown: { label: string; value: number }[] = [
    { label: "Rent", value: results.grossMonthlyRent },
    { label: "Empty time", value: -results.vacancyLoss },
    { label: "Loan payment (EMI)", value: -nonNegSafe(inputs.emi) },
    { label: "Property tax", value: -nonNegSafe(inputs.propertyTaxMonthly) },
    { label: "Insurance", value: -nonNegSafe(inputs.insuranceMonthly) },
    { label: "Repairs", value: -nonNegSafe(inputs.maintenanceMonthly) },
    { label: "Manager", value: -nonNegSafe(inputs.managementMonthly) },
    { label: "Water and power", value: -nonNegSafe(inputs.utilitiesMonthly) },
    { label: "Other costs", value: -nonNegSafe(inputs.otherExpensesMonthly) },
  ];

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Money left each month"
        description="Rent minus every cost of a rental property."
        actions={<GenerateReportButton buildContent={() => buildCashFlowReportContent(inputs, results)} />}
      />
      <SectionCard title="Each month">
        <div className={FIELD_GRID}>
          <NumberField label="Rent" value={inputs.monthlyRent} min={0} onChange={(v) => set("monthlyRent", v)} hint={formatNPR(inputs.monthlyRent)} />
          <NumberField label="Loan payment (EMI)" value={inputs.emi} min={0} onChange={(v) => set("emi", v)} hint={formatNPR(inputs.emi)} />
          <NumberField label="Repairs" value={inputs.maintenanceMonthly} min={0} onChange={(v) => set("maintenanceMonthly", v)} />
          <NumberField label="Water and power" value={inputs.utilitiesMonthly} min={0} onChange={(v) => set("utilitiesMonthly", v)} />
        </div>
        <MoreInputs>
          <NumberField label="Time empty" value={inputs.vacancyRatePct} min={0} max={100} step="0.1" onChange={(v) => set("vacancyRatePct", v)} suffix="%" />
          <NumberField label="Property tax" value={inputs.propertyTaxMonthly} min={0} onChange={(v) => set("propertyTaxMonthly", v)} />
          <NumberField label="Insurance" value={inputs.insuranceMonthly} min={0} onChange={(v) => set("insuranceMonthly", v)} />
          <NumberField label="Manager" value={inputs.managementMonthly} min={0} onChange={(v) => set("managementMonthly", v)} />
          <NumberField label="Other costs" value={inputs.otherExpensesMonthly} min={0} onChange={(v) => set("otherExpensesMonthly", v)} />
          <NumberField
            label="Your down payment"
            value={inputs.cashInvested ?? 0}
            min={0}
            onChange={(v) => set("cashInvested", v)}
            hint="To see your cash return"
          />
        </MoreInputs>
      </SectionCard>
      <Results>
        <FactRow label="Money left each month" value={formatNPR(results.netMonthlyCashFlow)} strong tone={results.isPositive ? "good" : "bad"} />
        {breakdown.map((row) => (
          <FactRow key={row.label} label={row.label} value={`${row.value < 0 ? "-" : ""}${formatNPR(Math.abs(row.value))}`} />
        ))}
      </Results>
      <Results title="In one year">
        <FactRow
          label="Money left"
          value={formatNPR(results.annualCashFlow)}
          hint="After the loan payments"
          strong
          tone={results.isPositive ? "good" : "bad"}
        />
        <FactRow label="Rent" value={formatNPR(results.annualRentalIncome)} hint="Without the empty time" />
        <FactRow label="Costs" value={formatNPR(results.annualExpenses)} hint="Without the loan" />
        <FactRow
          label="Cash return"
          value={results.cashOnCashReturnPct === null ? "—" : formatPercent(results.cashOnCashReturnPct)}
          hint={results.cashOnCashReturnPct === null ? "Fill in your down payment under More details" : "Money left, compared with your down payment"}
        />
      </Results>
    </div>
  );
}

function nonNegSafe(v: number | undefined): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0;
}
