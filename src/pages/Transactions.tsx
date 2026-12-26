import * as React from "react";
import { ReceiptText, Undo2 } from "lucide-react";
import { Card, RowIcon } from "@/components/ui/card";
import { FilterChips } from "@/components/ui/choice";
import { SearchField } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { ExportMenu } from "@/components/ui/export-menu";
import { supabase } from "@/lib/supabase";
import { cn, formatCurrency, formatDateTime, todayISO } from "@/lib/utils";
import { fetchAll } from "@/lib/fetch-all";
import { netIncome, netTransactionAmount } from "@/lib/money";
import { monthStartISO, nepalDay, weekStartISO } from "@/lib/nepal-time";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import type { TransactionWithRelations } from "@/lib/database.types";

type RangeFilter = "all" | "today" | "week" | "month";

const RANGES: { value: RangeFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
];

const METHODS = [{ value: "all", label: "Any way" }, ...Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => ({ value, label }))];

export default function Transactions() {
  const [transactions, setTransactions] = React.useState<TransactionWithRelations[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [range, setRange] = React.useState<RangeFilter>("all");
  const [method, setMethod] = React.useState("all");

  const load = React.useCallback(async () => {
    try {
      // Every page is loaded, so the total is never missing older payments.
      const rows = await fetchAll<TransactionWithRelations>((from, to) =>
        supabase
          .from("transactions")
          .select("*, booking:bookings(id, booking_number), guest:guests(id, full_name)")
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to)
      );
      setTransactions(rows);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const filtered = React.useMemo(() => {
    let rows = transactions;

    if (range !== "all") {
      const today = todayISO();
      const start = range === "today" ? today : range === "week" ? weekStartISO(today) : monthStartISO(today);
      rows = rows.filter((t) => nepalDay(t.created_at) >= start);
    }

    if (method !== "all") rows = rows.filter((t) => t.payment_method === method);

    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (t) =>
          t.guest?.full_name?.toLowerCase().includes(q) ||
          (t.booking?.booking_number ?? t.booking_number)?.toLowerCase().includes(q) ||
          t.notes?.toLowerCase().includes(q)
      );
    }

    return rows;
  }, [transactions, range, method, query]);

  const total = netIncome(filtered);

  const exportCsv = () => {
    const header = ["Transaction ID", "Booking", "Guest", "Amount", "Type", "Payment Method", "Date", "Notes"];
    const rows = filtered.map((t) => [
      t.id,
      t.booking?.booking_number ?? t.booking_number ?? "",
      t.guest?.full_name ?? "",
      netTransactionAmount(t),
      t.transaction_type,
      PAYMENT_METHOD_LABELS[t.payment_method],
      formatDateTime(t.created_at),
      t.notes ?? "",
    ]);
    rows.push(["Payments minus refunds", "", "", total, "", "", "", ""]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `transactions-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Excel/PDF generation libraries are only fetched when the user actually
  // asks to export (dynamic import), so the Transactions page itself stays
  // fast to load — most visits never touch these buttons.
  const exportExcel = async () => {
    const { downloadExcelWorkbook } = await import("@/lib/export-excel");
    downloadExcelWorkbook(`transactions-${todayISO()}.xlsx`, [
      {
        name: "Transactions",
        columns: [
          { header: "Booking", key: "booking" },
          { header: "Guest", key: "guest" },
          { header: "Amount", key: "amount", numeric: true },
          { header: "Payment Method", key: "method" },
          { header: "Type", key: "type" },
          { header: "Date", key: "date" },
          { header: "Notes", key: "notes" },
        ],
        rows: [...filtered.map((t) => ({
          booking: t.booking?.booking_number ?? t.booking_number ?? "",
          guest: t.guest?.full_name ?? "",
          amount: netTransactionAmount(t),
          method: PAYMENT_METHOD_LABELS[t.payment_method],
          type: t.transaction_type,
          date: formatDateTime(t.created_at),
          notes: t.notes ?? "",
        })), { booking: "Payments minus refunds", guest: "", amount: total, method: "", type: "", date: "", notes: "" }],
      },
    ]);
  };

  const exportPdf = async () => {
    const { downloadPdfReport } = await import("@/lib/export-pdf");
    downloadPdfReport({
      title: "Transactions Report",
      subtitle: `${filtered.length} transactions${range !== "all" ? ` · ${range === "today" ? "Today" : range === "week" ? "This Week" : "This Month"}` : ""}`,
      summary: [{ label: "Payments minus refunds", value: formatCurrency(total) }, { label: "Transactions", value: String(filtered.length) }],
      sections: [
        {
          columns: ["Booking", "Guest", "Amount", "Method", "Type", "Date"],
          rows: filtered.map((t) => [
            t.booking?.booking_number ?? t.booking_number ?? "—",
            t.guest?.full_name ?? "—",
            formatCurrency(netTransactionAmount(t)),
            PAYMENT_METHOD_LABELS[t.payment_method],
            t.transaction_type,
            formatDateTime(t.created_at),
          ]),
        },
      ],
      filename: `transactions-${todayISO()}.pdf`,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-bold text-slate-900 dark:text-slate-100">Transactions</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {loadError ? "Not loaded" : "Every payment and refund"}
          </p>
        </div>
        {!loading && !loadError && <ExportMenu onCsv={exportCsv} onExcel={exportExcel} onPdf={exportPdf} />}
      </div>

      <div className="space-y-3">
        <FilterChips label="When" options={RANGES} value={range} onChange={setRange} />
        <FilterChips label="How it was paid" options={METHODS} value={method} onChange={setMethod} />
        <SearchField value={query} onChange={setQuery} placeholder="Guest, booking or note" label="Search payments" />
      </div>

      {!loading && !loadError && (
        <Card className="flex items-center justify-between gap-3 p-5">
          <div>
            <p className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">Money received</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {filtered.length} {filtered.length === 1 ? "payment" : "payments"}, after refunds
            </p>
          </div>
          <p className="shrink-0 text-2xl font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">{formatCurrency(total)}</p>
        </Card>
      )}

      <Card className="overflow-hidden">
        {loading ? (
          <PageLoader />
        ) : loadError ? (
          <LoadError
            message="Couldn't load the transactions."
            onRetry={() => {
              setLoading(true);
              load();
            }}
          />
        ) : filtered.length === 0 ? (
          <EmptyState title="No transactions found" description="Payments recorded on bookings will appear here." />
        ) : (
          <>
            <div className="hidden xl:block">
              <Table>
                <THead>
                  <TR>
                    <TH>Booking</TH>
                    <TH>Guest</TH>
                    <TH>Amount</TH>
                    <TH>Method</TH>
                    <TH>Type</TH>
                    <TH>Date</TH>
                    <TH>Notes</TH>
                  </TR>
                </THead>
                <TBody>
                  {filtered.map((t) => (
                    <TR key={t.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{t.booking?.booking_number ?? t.booking_number ?? "—"}</TD>
                      <TD>{t.guest?.full_name ?? "—"}</TD>
                      <TD className={cn("font-semibold", t.transaction_type === "refund" && "text-rose-600 dark:text-rose-400")}>{formatCurrency(netTransactionAmount(t))}</TD>
                      <TD>{PAYMENT_METHOD_LABELS[t.payment_method]}</TD>
                      <TD className="capitalize">{t.transaction_type}</TD>
                      <TD>{formatDateTime(t.created_at)}</TD>
                      <TD className="max-w-[200px] truncate">{t.notes ?? "—"}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 px-4 xl:hidden">
              {filtered.map((t) => (
                <div key={t.id} className="flex items-start gap-3 py-4">
                  <RowIcon icon={t.transaction_type === "refund" ? Undo2 : ReceiptText} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-slate-100">{t.booking?.booking_number ?? t.booking_number ?? "—"}</p>
                        <p className="truncate text-sm text-slate-600 dark:text-slate-400">{t.guest?.full_name ?? "—"}</p>
                      </div>
                      <p className={cn("shrink-0 font-semibold", t.transaction_type === "refund" ? "text-rose-600 dark:text-rose-400" : "text-slate-900 dark:text-slate-100")}>
                        {formatCurrency(netTransactionAmount(t))}
                      </p>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{PAYMENT_METHOD_LABELS[t.payment_method]}</span>
                      <span className="capitalize">{t.transaction_type}</span>
                      <span>{formatDateTime(t.created_at)}</span>
                    </div>
                    {t.notes && <p className="mt-1 truncate text-xs text-slate-400 dark:text-slate-500">{t.notes}</p>}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
