import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { NumberField, ToolHeader, Results, SectionCard, MoreInputs, FIELD_GRID, Callout } from "../components/shared";
import { type RentalRoiInputs, calcRentalRoi } from "../lib/calculations";
import { formatNPR, formatNPRShort, formatPercent } from "../lib/format";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildRentalRoiReportContent } from "../reports/content/rentalRoiReport";

const DEFAULT_INPUTS: RentalRoiInputs = {
  propertyPrice: 15_000_000,
  downPayment: 3_000_000,
  annualRatePct: 10,
  loanTermYears: 20,
  monthlyRent: 55_000,
  monthlyExpenses: 3_000,
  annualMaintenance: 20_000,
  propertyTaxAnnual: 15_000,
  insuranceAnnual: 8_000,
  managementFeePct: 8,
  vacancyRatePct: 5,
  annualAppreciationPct: 5,
};

export default function RentalRoiCalculator() {
  const [inputs, setInputs] = React.useState<RentalRoiInputs>(DEFAULT_INPUTS);
  const set = <K extends keyof RentalRoiInputs>(key: K, value: number) => setInputs((prev) => ({ ...prev, [key]: value }));

  const results = React.useMemo(() => calcRentalRoi(inputs), [inputs]);

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Rental profit"
        description="How much a rental property can earn you, after every cost."
        actions={<GenerateReportButton buildContent={() => buildRentalRoiReportContent(inputs, results)} />}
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
          <NumberField label="Down payment" value={inputs.downPayment} min={0} onChange={(v) => set("downPayment", v)} hint={formatNPR(inputs.downPayment)} />
          <NumberField label="Interest a year" value={inputs.annualRatePct} min={0} step="0.1" onChange={(v) => set("annualRatePct", v)} suffix="%" />
          <NumberField label="Loan years" value={inputs.loanTermYears} min={1} max={40} onChange={(v) => set("loanTermYears", v)} suffix="yrs" />
          <NumberField
            label="Rent each month"
            value={inputs.monthlyRent}
            min={0}
            onChange={(v) => set("monthlyRent", v)}
            hint={formatNPR(inputs.monthlyRent)}
          />
          <NumberField label="Costs each month" value={inputs.monthlyExpenses} min={0} onChange={(v) => set("monthlyExpenses", v)} />
        </div>
        <MoreInputs>
          <NumberField
            label="Price growth a year"
            value={inputs.annualAppreciationPct}
            step="0.1"
            onChange={(v) => set("annualAppreciationPct", v)}
            suffix="%"
          />
          <NumberField label="Time empty" value={inputs.vacancyRatePct} min={0} max={100} step="0.1" onChange={(v) => set("vacancyRatePct", v)} suffix="%" />
          <NumberField
            label="Manager fee"
            value={inputs.managementFeePct}
            min={0}
            max={100}
            step="0.1"
            onChange={(v) => set("managementFeePct", v)}
            suffix="% of rent"
          />
          <NumberField label="Repairs a year" value={inputs.annualMaintenance} min={0} onChange={(v) => set("annualMaintenance", v)} />
          <NumberField label="Property tax a year" value={inputs.propertyTaxAnnual} min={0} onChange={(v) => set("propertyTaxAnnual", v)} />
          <NumberField label="Insurance a year" value={inputs.insuranceAnnual} min={0} onChange={(v) => set("insuranceAnnual", v)} />
        </MoreInputs>
      </SectionCard>
      <Results>
        <FactRow
          label="Money left each year"
          value={formatNPRShort(results.annualCashFlow)}
          hint="After costs and loan payments"
          strong
          tone={results.annualCashFlow >= 0 ? "good" : "bad"}
        />
        <FactRow label="Total return a year" value={formatPercent(results.rentalROIPct)} hint="Money left plus price growth (ROI)" />
        <FactRow label="Cash return a year" value={formatPercent(results.cashOnCashReturnPct)} hint="Money left, compared with your down payment" />
        <FactRow label="Rent each year" value={formatNPRShort(results.effectiveAnnualRent)} hint="Without the empty time" />
        <FactRow label="Costs each year" value={formatNPRShort(results.annualExpenses)} hint="Without the loan" />
        <FactRow label="Rent minus costs" value={formatNPRShort(results.netOperatingIncome)} />
        <FactRow label="Loan payment each month" value={formatNPR(results.monthlyEMI)} hint="EMI" />
        <FactRow label="Property value after 1 year" value={formatNPRShort(results.estimatedPropertyValueYear1)} />
      </Results>
      {results.annualCashFlow < 0 && <Callout tone="warning">You would need to add your own money each year to cover the costs.</Callout>}
    </div>
  );
}
