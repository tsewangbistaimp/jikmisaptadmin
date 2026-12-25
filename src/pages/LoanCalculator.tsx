import * as React from "react";
import { ArrowLeftRight, Building2, Home as HomeIcon, FileDown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FactList, FactRow } from "@/components/ui/fact-row";
import { FilterChips, MoreSection, SectionTiles } from "@/components/ui/choice";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { type PropertyInputs, type PropertyResults, calculatePropertyResults, calculateAtYear, formatNPR, formatPct } from "@/lib/loan-calculator";

// ============================================================================
// Real-Estate Investment Loan Calculator — a brand-new, fully isolated page.
// Not linked from, imported by, or affecting any existing feature: it reads
// nothing from and writes nothing to Supabase, reuses existing UI components
// (Card, Input, Label, Table) exactly as they already are, and all
// math lives in src/lib/loan-calculator.ts. Every input is editable and the
// results recompute live on every keystroke (plain React state + useMemo).
// ============================================================================

const PERIOD_OPTIONS = ["1", "5", "10", "15", "20", "custom"] as const;
type PeriodOption = (typeof PERIOD_OPTIONS)[number];

const PERIOD_LABELS: Record<PeriodOption, string> = {
  "1": "1 year",
  "5": "5 years",
  "10": "10 years",
  "15": "15 years",
  "20": "20 years",
  custom: "Other",
};

// Defaults from the spec: Apartment NPR 2.5 crore / rent 90,000-100,000;
// House NPR 6 crore / rent 70,000-90,000 (midpoints used below, editable).
const DEFAULT_APARTMENT: PropertyInputs = {
  price: 25_000_000,
  downPaymentPct: 20,
  annualInterestRatePct: 10,
  loanTermYears: 20,
  monthlyRent: 95_000,
  annualAppreciationPct: 5,
  monthlyExpenses: 5_000,
};

const DEFAULT_HOUSE: PropertyInputs = {
  price: 60_000_000,
  downPaymentPct: 20,
  annualInterestRatePct: 10,
  loanTermYears: 20,
  monthlyRent: 80_000,
  annualAppreciationPct: 5,
  monthlyExpenses: 10_000,
};

const H2 = "text-lg font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100";

function NumberField({
  label,
  value,
  onChange,
  hint,
  min,
  max,
  step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  hint?: string;
  min?: number;
  max?: number;
  step?: string | number;
}) {
  return (
    <div>
      <Label>{label}</Label>
      <Input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
      />
      {hint && <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">{hint}</p>}
    </div>
  );
}

function PropertyInputCard({ title, values, onChange }: { title: string; values: PropertyInputs; onChange: (v: PropertyInputs) => void }) {
  const set = <K extends keyof PropertyInputs>(key: K, value: number) => onChange({ ...values, [key]: value });

  return (
    <Card className="p-5">
      <h2 className={H2}>{title}</h2>
      <div className="mt-3 grid grid-cols-2 items-start gap-3 sm:gap-4">
        <div className="col-span-2">
          <NumberField label="Property price" value={values.price} min={0} onChange={(v) => set("price", v)} hint={formatNPR(values.price)} />
        </div>
        <NumberField
          label="Down payment %"
          value={values.downPaymentPct}
          min={0}
          max={100}
          onChange={(v) => set("downPaymentPct", Math.min(100, Math.max(0, v)))}
          hint={`The bank gives ${100 - Math.min(100, Math.max(0, values.downPaymentPct))}%`}
        />
        <NumberField label="Interest a year %" value={values.annualInterestRatePct} min={0} step="0.1" onChange={(v) => set("annualInterestRatePct", v)} />
        <NumberField label="Loan years" value={values.loanTermYears} min={1} onChange={(v) => set("loanTermYears", v)} />
        <NumberField
          label="Price growth %"
          value={values.annualAppreciationPct}
          step="0.1"
          onChange={(v) => set("annualAppreciationPct", v)}
          hint="Each year"
        />
        <NumberField label="Rent each month" value={values.monthlyRent} min={0} onChange={(v) => set("monthlyRent", v)} hint={formatNPR(values.monthlyRent)} />
        <NumberField
          label="Costs each month"
          value={values.monthlyExpenses}
          min={0}
          onChange={(v) => set("monthlyExpenses", v)}
          hint={formatNPR(values.monthlyExpenses)}
        />
      </div>
    </Card>
  );
}

function PropertyResultsPanel({ results }: { results: PropertyResults }) {
  const time = `${results.periodYears} ${results.periodYears === 1 ? "year" : "years"}`;
  return (
    <Card className="px-5 pb-5 pt-5">
      <h2 className={H2}>Result</h2>
      <FactList>
        <FactRow label="Pay the bank each month" hint="EMI" value={formatNPR(results.monthlyEMI)} strong />
        <FactRow
          label="Money left each month"
          hint="Rent minus EMI and costs"
          value={formatNPR(results.monthlyCashFlow)}
          tone={results.monthlyCashFlow >= 0 ? "good" : "bad"}
        />
        <FactRow label="Down payment" value={formatNPR(results.downPayment)} />
        <FactRow label="Loan from the bank" hint={`${results.loanToValuePct.toFixed(0)}% of the price`} value={formatNPR(results.loanAmount)} />
        <FactRow
          label={results.netInvestmentProfitLoss >= 0 ? `Profit after ${time}` : `Loss after ${time}`}
          hint="Price growth and rent, minus costs and interest"
          value={formatNPR(results.netInvestmentProfitLoss)}
          tone={results.netInvestmentProfitLoss >= 0 ? "good" : "bad"}
          strong
        />
      </FactList>
      <div className="mt-3 space-y-3">
        <MoreSection title={`After ${time}`} hint="Property, loan and rent">
          <FactList>
            <FactRow label="Property value" value={formatNPR(results.futurePropertyValue)} />
            <FactRow label="Price growth" value={formatNPR(results.propertyAppreciation)} />
            <FactRow label="Loan paid back" value={formatNPR(results.principalPaidInPeriod)} />
            <FactRow label="Interest paid" value={formatNPR(results.interestPaidInPeriod)} />
            <FactRow label="Loan left" value={formatNPR(results.remainingLoanBalance)} />
            <FactRow label="Your part of the property" hint="Value minus the loan left" value={formatNPR(results.ownerEquity)} />
            <FactRow label="Rent received" value={formatNPR(results.totalRentalIncomeInPeriod)} />
            <FactRow label="Costs paid" value={formatNPR(results.totalExpensesInPeriod)} />
          </FactList>
        </MoreSection>
        <MoreSection title="Whole loan" hint="Until it is paid back">
          <FactList>
            <FactRow label="Monthly payments" value={results.totalPayments} />
            <FactRow label="Paid to the bank" value={formatNPR(results.totalPaidToBankFullTerm)} />
            <FactRow label="Interest in total" value={formatNPR(results.totalInterestFullTerm)} />
          </FactList>
        </MoreSection>
        <MoreSection title="Rent" hint="Each month and each year">
          <FactList>
            <FactRow label="Rent each month" value={formatNPR(results.monthlyRentalIncome)} />
            <FactRow label="Rent each year" value={formatNPR(results.annualRentalIncome)} />
            <FactRow label="Rent compared with price" hint="Rental yield" value={formatPct(results.rentalYieldPct)} />
            <FactRow
              label="Money left each year"
              hint="After EMI and costs"
              value={formatNPR(results.annualCashFlow)}
              tone={results.annualCashFlow >= 0 ? "good" : "bad"}
            />
          </FactList>
        </MoreSection>
      </div>
    </Card>
  );
}

interface ComparisonRow {
  label: string;
  apartment: string;
  house: string;
}

function buildComparisonRows(
  apartmentResults: PropertyResults,
  houseResults: PropertyResults,
  apartment5: ReturnType<typeof calculateAtYear>,
  apartment10: ReturnType<typeof calculateAtYear>,
  house5: ReturnType<typeof calculateAtYear>,
  house10: ReturnType<typeof calculateAtYear>,
): ComparisonRow[] {
  return [
    { label: "Down payment", apartment: formatNPR(apartmentResults.downPayment), house: formatNPR(houseResults.downPayment) },
    { label: "Loan", apartment: formatNPR(apartmentResults.loanAmount), house: formatNPR(houseResults.loanAmount) },
    { label: "Pay each month (EMI)", apartment: formatNPR(apartmentResults.monthlyEMI), house: formatNPR(houseResults.monthlyEMI) },
    {
      label: `Interest in ${apartmentResults.periodYears} years`,
      apartment: formatNPR(apartmentResults.interestPaidInPeriod),
      house: formatNPR(houseResults.interestPaidInPeriod),
    },
    { label: "Rent each month", apartment: formatNPR(apartmentResults.monthlyRentalIncome), house: formatNPR(houseResults.monthlyRentalIncome) },
    { label: "Rent compared with price", apartment: formatPct(apartmentResults.rentalYieldPct), house: formatPct(houseResults.rentalYieldPct) },
    { label: "Money left each month", apartment: formatNPR(apartmentResults.monthlyCashFlow), house: formatNPR(houseResults.monthlyCashFlow) },
    { label: "Value after 5 years", apartment: formatNPR(apartment5.propertyValue), house: formatNPR(house5.propertyValue) },
    { label: "Value after 10 years", apartment: formatNPR(apartment10.propertyValue), house: formatNPR(house10.propertyValue) },
    { label: "Loan left after 5 years", apartment: formatNPR(apartment5.remainingLoanBalance), house: formatNPR(house5.remainingLoanBalance) },
    { label: "Loan left after 10 years", apartment: formatNPR(apartment10.remainingLoanBalance), house: formatNPR(house10.remainingLoanBalance) },
    { label: "Your part after 5 years", apartment: formatNPR(apartment5.ownerEquity), house: formatNPR(house5.ownerEquity) },
    { label: "Your part after 10 years", apartment: formatNPR(apartment10.ownerEquity), house: formatNPR(house10.ownerEquity) },
    {
      label: `Rent in ${apartmentResults.periodYears} years`,
      apartment: formatNPR(apartmentResults.totalRentalIncomeInPeriod),
      house: formatNPR(houseResults.totalRentalIncomeInPeriod),
    },
    {
      label: `Profit or loss after ${apartmentResults.periodYears} years`,
      apartment: formatNPR(apartmentResults.netInvestmentProfitLoss),
      house: formatNPR(houseResults.netInvestmentProfitLoss),
    },
  ];
}

export default function LoanCalculator() {
  const [apartment, setApartment] = React.useState<PropertyInputs>(DEFAULT_APARTMENT);
  const [house, setHouse] = React.useState<PropertyInputs>(DEFAULT_HOUSE);
  const [section, setSection] = React.useState<"apartment" | "house" | "compare">("apartment");
  const [period, setPeriod] = React.useState<PeriodOption>("5");
  const [customYears, setCustomYears] = React.useState(5);
  const [generatingPdf, setGeneratingPdf] = React.useState(false);

  // Lazy-loaded so jsPDF/autotable only download when a report is actually
  // requested — same code-splitting pattern Reports.tsx already uses for its
  // PDF exports. Passes only the raw calculator inputs; the report module
  // derives every figure itself via the same calculatePropertyResults
  // function this page already uses, so the PDF can never show numbers that
  // disagree with what's on screen.
  const handleGeneratePdf = async () => {
    setGeneratingPdf(true);
    try {
      const { downloadInvestmentReportPdf } = await import("@/lib/investment-report-pdf");
      downloadInvestmentReportPdf({ apartment, house });
    } finally {
      setGeneratingPdf(false);
    }
  };

  const periodYears = period === "custom" ? Math.max(0, customYears || 0) : Number(period);

  const apartmentResults = React.useMemo(() => calculatePropertyResults(apartment, periodYears), [apartment, periodYears]);
  const houseResults = React.useMemo(() => calculatePropertyResults(house, periodYears), [house, periodYears]);

  const apartment5 = React.useMemo(() => calculateAtYear(apartment, 5), [apartment]);
  const apartment10 = React.useMemo(() => calculateAtYear(apartment, 10), [apartment]);
  const house5 = React.useMemo(() => calculateAtYear(house, 5), [house]);
  const house10 = React.useMemo(() => calculateAtYear(house, 10), [house]);

  const comparisonRows = buildComparisonRows(apartmentResults, houseResults, apartment5, apartment10, house5, house10);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Loan Calculator</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Buy an apartment or a house? This does not change your bookings.</p>
        </div>
        <Button variant="outline" onClick={handleGeneratePdf} loading={generatingPdf} className="shrink-0">
          <FileDown className="h-4 w-4" /> PDF report
        </Button>
      </div>

      <SectionTiles
        label="What to show"
        value={section}
        onChange={setSection}
        tiles={[
          { value: "apartment", label: "Apartment", icon: Building2 },
          { value: "house", label: "House", icon: HomeIcon },
          { value: "compare", label: "Compare", icon: ArrowLeftRight },
        ]}
      />

      <div className="flex flex-wrap items-center gap-3">
        <FilterChips
          label="Show the result after"
          options={PERIOD_OPTIONS.map((value) => ({ value, label: PERIOD_LABELS[value] }))}
          value={period}
          onChange={setPeriod}
          className="min-w-0"
        />
        {period === "custom" && (
          <Input
            type="number"
            aria-label="Years"
            min={0}
            value={customYears}
            onChange={(e) => setCustomYears(e.target.value === "" ? 0 : Number(e.target.value))}
            className="w-24"
          />
        )}
      </div>

      {section !== "compare" && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
          {section === "apartment" ? (
            <PropertyInputCard title="Apartment" values={apartment} onChange={setApartment} />
          ) : (
            <PropertyInputCard title="House" values={house} onChange={setHouse} />
          )}
          <PropertyResultsPanel key={section} results={section === "apartment" ? apartmentResults : houseResults} />
        </div>
      )}

      {section === "compare" && (
        <Card className="overflow-hidden">
          {/* A phone is too narrow for three columns. */}
          <ul className="divide-y divide-slate-100 px-5 py-2 md:hidden dark:divide-slate-800">
            {comparisonRows.map((row) => (
              <li key={row.label} className="py-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{row.label}</p>
                <div className="mt-1 grid grid-cols-2 gap-3">
                  {[
                    ["Apartment", row.apartment],
                    ["House", row.house],
                  ].map(([name, value]) => (
                    <div key={name}>
                      <p className="text-[13px] text-slate-500 dark:text-slate-400">{name}</p>
                      <p className="text-[15px] text-slate-900 dark:text-slate-100">{value}</p>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
            <Table>
              <THead>
                <TR>
                  <TH></TH>
                  <TH>Apartment</TH>
                  <TH>House</TH>
                </TR>
              </THead>
              <TBody>
                {comparisonRows.map((row) => (
                  <TR key={row.label}>
                    <TD className="font-medium text-slate-700 dark:text-slate-300">{row.label}</TD>
                    <TD>{row.apartment}</TD>
                    <TD>{row.house}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        </Card>
      )}
    </div>
  );
}
