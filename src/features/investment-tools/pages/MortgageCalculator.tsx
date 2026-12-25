import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { NumberField, ToolHeader, Results, SectionCard, FIELD_GRID } from "../components/shared";
import { PrincipalVsInterestChart } from "../components/charts";
import { type MortgageInputs, calcMortgage } from "../lib/calculations";
import { formatNPR, formatNPRShort } from "../lib/format";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildMortgageReportContent } from "../reports/content/mortgageReport";

const DEFAULT_INPUTS: MortgageInputs = {
  propertyPrice: 15_000_000,
  downPaymentPct: 20,
  annualRatePct: 10,
  termYears: 20,
};

export default function MortgageCalculator() {
  const [inputs, setInputs] = React.useState<MortgageInputs>(DEFAULT_INPUTS);
  const set = <K extends keyof MortgageInputs>(key: K, value: number) => setInputs((prev) => ({ ...prev, [key]: value }));

  const results = React.useMemo(() => calcMortgage(inputs), [inputs]);

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Monthly loan payment"
        description="How much you pay the bank each month."
        actions={<GenerateReportButton buildContent={() => buildMortgageReportContent(inputs, results)} />}
      />
      <SectionCard title="Your loan">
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
            onChange={(v) => set("downPaymentPct", Math.min(100, Math.max(0, v)))}
            suffix="%"
            hint={formatNPR(results.downPayment)}
          />
          <NumberField label="Interest a year" value={inputs.annualRatePct} min={0} step="0.1" onChange={(v) => set("annualRatePct", v)} suffix="%" />
          <NumberField label="Loan years" value={inputs.termYears} min={1} max={40} onChange={(v) => set("termYears", v)} suffix="yrs" />
        </div>
      </SectionCard>
      <Results>
        <FactRow label="Pay each month" value={formatNPR(results.monthlyEMI)} hint="EMI" strong />
        <FactRow label="Down payment" value={formatNPRShort(results.downPayment)} />
        <FactRow label="Loan from the bank" value={formatNPRShort(results.loanAmount)} />
        <FactRow label="Interest you pay" value={formatNPRShort(results.totalInterest)} tone="bad" />
        <FactRow label="Everything you pay the bank" value={formatNPRShort(results.totalAmountPaid)} hint={`${results.totalPayments} monthly payments`} />
      </Results>
      <PrincipalVsInterestChart principal={results.totalPrincipal} interest={results.totalInterest} />
    </div>
  );
}
