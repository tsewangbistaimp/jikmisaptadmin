import * as React from "react";
import { FactRow } from "@/components/ui/fact-row";
import { NumberField, ToolHeader, Results, SectionCard, FIELD_GRID } from "../components/shared";
import { type RentalYieldInputs, calcRentalYield } from "../lib/calculations";
import { formatNPR, formatPercent } from "../lib/format";
import { GenerateReportButton } from "../reports/GenerateReportButton";
import { buildRentalYieldReportContent } from "../reports/content/rentalYieldReport";

const DEFAULT_INPUTS: RentalYieldInputs = {
  propertyPrice: 15_000_000,
  monthlyRent: 55_000,
  annualExpenses: 60_000,
};

export default function RentalYieldCalculator() {
  const [inputs, setInputs] = React.useState<RentalYieldInputs>(DEFAULT_INPUTS);
  const set = <K extends keyof RentalYieldInputs>(key: K, value: number) => setInputs((prev) => ({ ...prev, [key]: value }));

  const results = React.useMemo(() => calcRentalYield(inputs), [inputs]);

  return (
    <div className="space-y-5">
      <ToolHeader
        title="Rent compared with price"
        description="Rent of one year as a part of the property price (rental yield)."
        actions={<GenerateReportButton buildContent={() => buildRentalYieldReportContent(inputs, results)} />}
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
          <NumberField
            label="Rent each month"
            value={inputs.monthlyRent}
            min={0}
            onChange={(v) => set("monthlyRent", v)}
            hint={formatNPR(inputs.monthlyRent)}
          />
          <NumberField
            label="Costs each year"
            value={inputs.annualExpenses}
            min={0}
            onChange={(v) => set("annualExpenses", v)}
            hint={formatNPR(inputs.annualExpenses)}
          />
        </div>
      </SectionCard>
      <Results>
        <FactRow
          label="After costs"
          value={formatPercent(results.netYieldPct)}
          hint="Net yield, the more real number"
          strong
          tone={results.netYieldPct >= 0 ? "good" : "bad"}
        />
        <FactRow label="Before costs" value={formatPercent(results.grossYieldPct)} hint="Gross yield" />
        <FactRow label="Rent each year" value={formatNPR(results.annualRent)} />
      </Results>
    </div>
  );
}
