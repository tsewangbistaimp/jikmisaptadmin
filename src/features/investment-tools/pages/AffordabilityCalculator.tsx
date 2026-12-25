import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { NumberField, ToolHeader, Results, SectionCard, MoreInputs, FIELD_GRID } from "../components/shared";
import { type AffordabilityInputs, calcAffordability } from "../lib/calculations";
import { formatNPR, formatNPRShort, formatPercent } from "../lib/format";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildAffordabilityReportContent } from "../reports/content/affordabilityReport";

const DEFAULT_INPUTS: AffordabilityInputs = {
  monthlyIncome: 150_000,
  otherMonthlyIncome: 0,
  existingMonthlyDebt: 10_000,
  availableDownPayment: 3_000_000,
  annualRatePct: 10,
  termYears: 20,
  desiredDTIPct: 40,
};

export default function AffordabilityCalculator() {
  const [inputs, setInputs] = React.useState<AffordabilityInputs>(DEFAULT_INPUTS);
  const set = <K extends keyof AffordabilityInputs>(key: K, value: number) => setInputs((prev) => ({ ...prev, [key]: value }));

  const results = React.useMemo(() => calcAffordability(inputs), [inputs]);

  return (
    <div className="space-y-5">
      <ToolHeader
        title="What can I afford?"
        description="The highest property price that fits your income."
        actions={<GenerateReportButton buildContent={() => buildAffordabilityReportContent(inputs, results)} />}
      />
      <SectionCard title="Your money">
        <div className={FIELD_GRID}>
          <NumberField
            label="Income each month"
            value={inputs.monthlyIncome}
            min={0}
            onChange={(v) => set("monthlyIncome", v)}
            hint={formatNPR(inputs.monthlyIncome)}
          />
          <NumberField
            label="Down payment"
            value={inputs.availableDownPayment}
            min={0}
            onChange={(v) => set("availableDownPayment", v)}
            hint={formatNPR(inputs.availableDownPayment)}
          />
          <NumberField label="Interest a year" value={inputs.annualRatePct} min={0} step="0.1" onChange={(v) => set("annualRatePct", v)} suffix="%" />
          <NumberField label="Loan years" value={inputs.termYears} min={1} max={40} onChange={(v) => set("termYears", v)} suffix="yrs" />
        </div>
        <MoreInputs>
          <NumberField label="Other income a month" value={inputs.otherMonthlyIncome} min={0} onChange={(v) => set("otherMonthlyIncome", v)} />
          <NumberField label="Loans you pay now" value={inputs.existingMonthlyDebt} min={0} onChange={(v) => set("existingMonthlyDebt", v)} hint="Each month" />
          <NumberField
            label="Part of income for loans"
            value={inputs.desiredDTIPct}
            min={0}
            max={100}
            step="0.1"
            onChange={(v) => set("desiredDTIPct", v)}
            suffix="%"
            hint="Usually 30 to 43%"
          />
        </MoreInputs>
      </SectionCard>
      <Results>
        <FactRow label="Highest property price" value={formatNPR(results.maxEstimatedPropertyPrice)} strong />
        <FactRow label="Pay each month" value={formatNPR(results.estimatedEMI)} hint="EMI" />
        <FactRow label="Down payment" value={formatNPR(results.requiredDownPayment)} />
        <FactRow label="Loan from the bank" value={formatNPRShort(results.maxEstimatedLoan)} />
        <FactRow label="Highest payment you can manage" value={formatNPRShort(results.maxAffordableMonthlyPayment)} hint="Each month" />
        <FactRow
          label="Income left each month"
          value={formatNPRShort(results.remainingMonthlyIncome)}
          hint={`From ${formatNPRShort(results.totalMonthlyIncome)}`}
        />
        <FactRow label="Part of income for loans" value={formatPercent(results.dtiRatioPct)} />
      </Results>
    </div>
  );
}
