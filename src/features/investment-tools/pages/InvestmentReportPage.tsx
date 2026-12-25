import * as React from "react";
import { FileDown } from "lucide-react";
import { FactRow } from "@/components/ui/fact-row";
import { Input, Label } from "@/components/ui/input";
import { NumberField, SelectField, ToolHeader, Results, SectionCard, MoreInputs, FIELD_GRID, Button } from "../components/shared";
import { type SinglePropertyInputs, type PropertyType, buildSinglePropertyBundle } from "../lib/calculations";
import { formatNPR, formatNPRShort, formatPercent } from "../lib/format";

const TYPE_OPTIONS: { value: PropertyType; label: string }[] = [
  { value: "apartment", label: "Apartment" },
  { value: "house", label: "House" },
  { value: "commercial", label: "Commercial" },
  { value: "other", label: "Other" },
];

const DEFAULT_INPUTS: SinglePropertyInputs = {
  propertyName: "Sample Property",
  propertyType: "apartment",
  propertyPrice: 15_000_000,
  downPaymentPct: 20,
  annualRatePct: 10,
  termYears: 20,
  monthlyRent: 55_000,
  monthlyExpenses: 3_000,
  annualMaintenance: 20_000,
  propertyTaxAnnual: 15_000,
  insuranceAnnual: 8_000,
  managementFeePct: 8,
  vacancyRatePct: 5,
  annualAppreciationPct: 5,
  annualRentIncreasePct: 3,
  projectionYears: 20,
};

export default function InvestmentReportPage() {
  const [inputs, setInputs] = React.useState<SinglePropertyInputs>(DEFAULT_INPUTS);
  const [generating, setGenerating] = React.useState(false);
  const set = <K extends keyof SinglePropertyInputs>(key: K, value: SinglePropertyInputs[K]) => setInputs((prev) => ({ ...prev, [key]: value }));

  const bundle = React.useMemo(() => buildSinglePropertyBundle(inputs), [inputs]);
  const last = bundle.projection[bundle.projection.length - 1];

  const handleGeneratePdf = async () => {
    setGenerating(true);
    try {
      const { downloadInvestmentToolsReportPdf } = await import("../pdf/investment-tools-report-pdf");
      downloadInvestmentToolsReportPdf(inputs);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-5">
      <ToolHeader title="PDF report" description="A 10-page report about one property, to share or print." />
      <SectionCard title="Property">
        <div className={FIELD_GRID}>
          <div className="col-span-2">
            <Label>Property name</Label>
            <Input value={inputs.propertyName} onChange={(e) => set("propertyName", e.target.value)} placeholder="Sunrise Apartment, Baneshwor" />
          </div>
          <SelectField label="Type" value={inputs.propertyType} onChange={(v) => set("propertyType", v)} options={TYPE_OPTIONS} />
          <NumberField
            label="Rent each month"
            value={inputs.monthlyRent}
            min={0}
            onChange={(v) => set("monthlyRent", v)}
            hint={formatNPR(inputs.monthlyRent)}
          />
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
          <NumberField label="Years to show" value={inputs.projectionYears} min={1} max={30} onChange={(v) => set("projectionYears", v)} suffix="yrs" />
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
          <NumberField label="Time empty" value={inputs.vacancyRatePct} min={0} max={100} step="0.1" onChange={(v) => set("vacancyRatePct", v)} suffix="%" />
          <NumberField label="Costs each month" value={inputs.monthlyExpenses} min={0} onChange={(v) => set("monthlyExpenses", v)} />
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
      <Results title="Main numbers in the report">
        <FactRow label="Loan payment each month" value={formatNPR(bundle.mortgage.monthlyEMI)} hint="EMI" />
        <FactRow label="Down payment" value={formatNPRShort(bundle.mortgage.downPayment)} />
        <FactRow label="Loan from the bank" value={formatNPRShort(bundle.mortgage.loanAmount)} />
        <FactRow
          label="Money left each year"
          value={formatNPRShort(bundle.rentalRoi.annualCashFlow)}
          tone={bundle.rentalRoi.annualCashFlow >= 0 ? "good" : "bad"}
        />
        <FactRow label="Rent compared with price" value={formatPercent(bundle.rentalYield.grossYieldPct)} />
        <FactRow label={`Value after ${inputs.projectionYears} years`} value={formatNPRShort(bundle.appreciation.futureValue)} />
        <FactRow label="Your part at the end" value={formatNPRShort(last?.ownerEquity ?? 0)} />
        <FactRow label="Total return" value={formatNPRShort(last?.cumulativeReturn ?? 0)} tone={(last?.cumulativeReturn ?? 0) >= 0 ? "good" : "bad"} />
      </Results>
      <Button onClick={handleGeneratePdf} loading={generating} className="w-full sm:w-auto">
        <FileDown className="h-5 w-5" /> Make the PDF
      </Button>
    </div>
  );
}
