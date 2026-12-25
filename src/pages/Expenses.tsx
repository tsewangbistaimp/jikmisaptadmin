import * as React from "react";
import { toast } from "sonner";
import { Search, Plus, Paperclip, PiggyBank, PieChart, Receipt, ListTodo, CheckCircle2, Circle, AlertTriangle, SlidersHorizontal } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ChoiceButtons, FilterChips, SectionTiles } from "@/components/ui/choice";
import { FactRow } from "@/components/ui/fact-row";
import { RowActions } from "@/components/ui/row-menu";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { ExpenseFormDialog, DeleteExpenseDialog } from "@/components/expenses/ExpenseDialogs";
import { ReminderFormDialog, DeleteReminderDialog } from "@/components/expenses/ReminderDialogs";
import { BudgetsDialog } from "@/components/expenses/BudgetsDialog";
import { ExportMenu } from "@/components/ui/export-menu";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency, formatDate, todayISO, advanceDate, cn } from "@/lib/utils";
import { fetchAll } from "@/lib/fetch-all";
import { addMonthsISO, monthStartISO, nepalMonth, weekStartISO } from "@/lib/nepal-time";
import { EXPENSE_PAYMENT_METHOD_LABELS, EXPENSE_STATUS_LABELS, UTILITY_CATEGORY_NAMES } from "@/lib/constants";
import { expenseStatusTone, expensePriorityTone } from "@/lib/badge-tones";
import type { ExpenseCategory, ExpenseReminder, ExpenseWithCategory } from "@/lib/database.types";

type RangeFilter = "all" | "today" | "week" | "month";

export default function Expenses() {
  const { isAdmin } = useAuth();
  const [expenses, setExpenses] = React.useState<ExpenseWithCategory[]>([]);
  const [categories, setCategories] = React.useState<ExpenseCategory[]>([]);
  const [reminders, setReminders] = React.useState<ExpenseReminder[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [section, setSection] = React.useState<"list" | "bills" | "summary">("list");
  const [toolsOpen, setToolsOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [range, setRange] = React.useState<RangeFilter>("all");
  const [categoryFilter, setCategoryFilter] = React.useState("all");
  const [statusFilter, setStatusFilter] = React.useState("all");

  const [editingExpense, setEditingExpense] = React.useState<ExpenseWithCategory | "new" | null>(null);
  const [deletingExpense, setDeletingExpense] = React.useState<ExpenseWithCategory | null>(null);

  const [editingReminder, setEditingReminder] = React.useState<ExpenseReminder | "new" | null>(null);
  const [deletingReminder, setDeletingReminder] = React.useState<ExpenseReminder | null>(null);
  const [showAllReminders, setShowAllReminders] = React.useState(false);
  const [budgetsOpen, setBudgetsOpen] = React.useState(false);

  const loadCategories = React.useCallback(async () => {
    const { data } = await supabase.from("expense_categories").select("*").order("name");
    setCategories((data as ExpenseCategory[]) ?? []);
  }, []);

  const loadExpenses = React.useCallback(async () => {
    try {
      // Every page is loaded, so the totals never miss older expenses.
      const rows = await fetchAll<ExpenseWithCategory>((from, to) =>
        supabase
          .from("expenses")
          .select("*, category:expense_categories(id, name)")
          .order("date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to),
      );
      setExpenses(rows);
    } catch {
      toast.error("Couldn't load the expenses. The totals may be wrong. Refresh the page.");
    }
  }, []);

  const loadReminders = React.useCallback(async () => {
    const { data } = await supabase
      .from("expense_reminders")
      .select("*")
      .order("is_completed", { ascending: true })
      .order("due_date", { ascending: true, nullsFirst: false });
    setReminders((data as ExpenseReminder[]) ?? []);
  }, []);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    await Promise.all([loadCategories(), loadExpenses(), loadReminders()]);
    setLoading(false);
  }, [loadCategories, loadExpenses, loadReminders]);

  React.useEffect(() => {
    loadAll();
  }, [loadAll]);

  // ---------------------------------------------------------------------
  // Stats (always computed from the full, unfiltered expense list)
  // ---------------------------------------------------------------------
  const stats = React.useMemo(() => {
    const today = todayISO();
    const monthStart = monthStartISO(today);
    const yearStart = `${today.slice(0, 4)}-01-01`;

    let todayTotal = 0;
    let monthTotal = 0;
    let yearTotal = 0;
    let pendingTotal = 0;
    let pendingCount = 0;
    const byCategory = new Map<string, number>();

    for (const e of expenses) {
      const amt = Number(e.amount);
      if (e.date === today) todayTotal += amt;
      if (e.date >= monthStart) monthTotal += amt;
      if (e.date >= yearStart) yearTotal += amt;
      if (e.status === "pending") {
        pendingTotal += amt;
        pendingCount += 1;
      }
      const catName = e.category?.name ?? "Other Expenses";
      byCategory.set(catName, (byCategory.get(catName) ?? 0) + amt);
    }

    let topCategory = "—";
    let topAmount = 0;
    for (const [name, amt] of byCategory) {
      if (amt > topAmount) {
        topAmount = amt;
        topCategory = name;
      }
    }

    return { todayTotal, monthTotal, yearTotal, pendingTotal, pendingCount, topCategory, topAmount };
  }, [expenses]);

  // ---------------------------------------------------------------------
  // Budget vs Actual, expense trends/insights, utility tracking — all
  // derived from a shared trailing-6-month per-category breakdown so each
  // section stays consistent with the others.
  // ---------------------------------------------------------------------
  const insights = React.useMemo(() => {
    const thisMonthStart = monthStartISO(todayISO());
    const thisMonthKey = nepalMonth(thisMonthStart);
    const lastMonthKey = nepalMonth(addMonthsISO(thisMonthStart, -1));
    const sixMonthsAgo = addMonthsISO(thisMonthStart, -5);

    const monthlyByCategory = new Map<string, Map<string, number>>();
    const monthlyTotal = new Map<string, number>();

    for (const e of expenses) {
      if (e.date < sixMonthsAgo) continue;
      const key = nepalMonth(e.date);
      const amt = Number(e.amount);
      monthlyTotal.set(key, (monthlyTotal.get(key) ?? 0) + amt);
      if (e.category_id) {
        const catMap = monthlyByCategory.get(e.category_id) ?? new Map<string, number>();
        catMap.set(key, (catMap.get(key) ?? 0) + amt);
        monthlyByCategory.set(e.category_id, catMap);
      }
    }

    const thisMonthTotal = monthlyTotal.get(thisMonthKey) ?? 0;
    const lastMonthTotal = monthlyTotal.get(lastMonthKey) ?? 0;
    const expenseGrowthPct =
      lastMonthTotal === 0 ? (thisMonthTotal > 0 ? 100 : 0) : Math.round(((thisMonthTotal - lastMonthTotal) / lastMonthTotal) * 1000) / 10;

    const monthTotals = Array.from(monthlyTotal.values());
    const avgMonthlyExpense = monthTotals.length > 0 ? monthTotals.reduce((a, b) => a + b, 0) / monthTotals.length : 0;

    const budgetVsActual = categories
      .filter((c) => c.monthly_budget != null)
      .map((c) => {
        const actual = monthlyByCategory.get(c.id)?.get(thisMonthKey) ?? 0;
        const budget = Number(c.monthly_budget);
        const pct = budget > 0 ? Math.round((actual / budget) * 100) : 0;
        return { category: c, actual, budget, pct, overspent: actual > budget };
      })
      .sort((a, b) => b.pct - a.pct);

    // Flag a category as "unusual" only once it has real trailing history
    // (avg spend of at least NPR 500 across other months) and this month
    // is at least 50% above that average — a category with one small
    // one-off expense shouldn't get flagged as a spike.
    const unusualAlerts: { name: string; thisMonth: number; average: number }[] = [];
    for (const c of categories) {
      const catMap = monthlyByCategory.get(c.id);
      if (!catMap) continue;
      const thisMonthAmt = catMap.get(thisMonthKey) ?? 0;
      const otherMonths = Array.from(catMap.entries()).filter(([k]) => k !== thisMonthKey);
      if (otherMonths.length === 0) continue;
      const avg = otherMonths.reduce((s, [, v]) => s + v, 0) / otherMonths.length;
      if (avg >= 500 && thisMonthAmt > avg * 1.5) {
        unusualAlerts.push({ name: c.name, thisMonth: thisMonthAmt, average: avg });
      }
    }

    const utilityBreakdown = UTILITY_CATEGORY_NAMES.map((name) => {
      const cat = categories.find((c) => c.name === name);
      const amount = cat ? (monthlyByCategory.get(cat.id)?.get(thisMonthKey) ?? 0) : 0;
      return { name, amount };
    });

    const thisMonthByCategory = categories.map((c) => ({ name: c.name, amount: monthlyByCategory.get(c.id)?.get(thisMonthKey) ?? 0 }));
    const spentCategories = thisMonthByCategory.filter((c) => c.amount > 0);
    const highestCategory = spentCategories.length ? spentCategories.reduce((a, b) => (b.amount > a.amount ? b : a)) : null;
    const lowestCategory = spentCategories.length ? spentCategories.reduce((a, b) => (b.amount < a.amount ? b : a)) : null;

    return { budgetVsActual, unusualAlerts, utilityBreakdown, expenseGrowthPct, avgMonthlyExpense, highestCategory, lowestCategory };
  }, [expenses, categories]);

  // ---------------------------------------------------------------------
  // Filtering
  // ---------------------------------------------------------------------
  const filtered = React.useMemo(() => {
    let rows = expenses;

    if (range !== "all") {
      const today = todayISO();
      const start = range === "today" ? today : range === "week" ? weekStartISO(today) : monthStartISO(today);
      rows = rows.filter((e) => e.date >= start);
    }

    if (categoryFilter !== "all") rows = rows.filter((e) => e.category_id === categoryFilter);
    if (statusFilter !== "all") rows = rows.filter((e) => e.status === statusFilter);

    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.category?.name?.toLowerCase().includes(q) ||
          e.paid_by?.toLowerCase().includes(q) ||
          e.description?.toLowerCase().includes(q),
      );
    }

    return rows;
  }, [expenses, range, categoryFilter, statusFilter, query]);

  const filteredTotal = filtered.reduce((s, e) => s + Number(e.amount), 0);

  const exportCsv = () => {
    const header = ["Title", "Category", "Amount", "Date", "Payment Method", "Paid By", "Status", "Description"];
    const rows = filtered.map((e) => [
      e.title,
      e.category?.name ?? "",
      e.amount,
      e.date,
      EXPENSE_PAYMENT_METHOD_LABELS[e.payment_method],
      e.paid_by ?? "",
      EXPENSE_STATUS_LABELS[e.status],
      e.description ?? "",
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `expenses-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportExcel = async () => {
    const { downloadExcelWorkbook } = await import("@/lib/export-excel");
    downloadExcelWorkbook(`expenses-${todayISO()}.xlsx`, [
      {
        name: "Expenses",
        columns: [
          { header: "Title", key: "title" },
          { header: "Category", key: "category" },
          { header: "Amount", key: "amount", numeric: true },
          { header: "Date", key: "date" },
          { header: "Payment Method", key: "method" },
          { header: "Paid By", key: "paidBy" },
          { header: "Status", key: "status" },
          { header: "Description", key: "description" },
        ],
        rows: filtered.map((e) => ({
          title: e.title,
          category: e.category?.name ?? "",
          amount: Number(e.amount),
          date: e.date,
          method: EXPENSE_PAYMENT_METHOD_LABELS[e.payment_method],
          paidBy: e.paid_by ?? "",
          status: EXPENSE_STATUS_LABELS[e.status],
          description: e.description ?? "",
        })),
      },
    ]);
  };

  const exportPdf = async () => {
    const { downloadPdfReport } = await import("@/lib/export-pdf");
    downloadPdfReport({
      title: "Expenses Report",
      subtitle: `${filtered.length} expenses`,
      summary: [
        { label: "Total Amount", value: formatCurrency(filteredTotal), tone: "negative" },
        { label: "Expenses", value: String(filtered.length) },
        { label: "Pending", value: `${stats.pendingCount} · ${formatCurrency(stats.pendingTotal)}` },
      ],
      sections: [
        {
          columns: ["Title", "Category", "Amount", "Date", "Method", "Status"],
          rows: filtered.map((e) => [
            e.title,
            e.category?.name ?? "—",
            formatCurrency(e.amount),
            formatDate(e.date),
            EXPENSE_PAYMENT_METHOD_LABELS[e.payment_method],
            EXPENSE_STATUS_LABELS[e.status],
          ]),
        },
      ],
      filename: `expenses-${todayISO()}.pdf`,
    });
  };

  const viewReceipt = async (path: string) => {
    const { data, error } = await supabase.storage.from("expense-receipts").createSignedUrl(path, 300);
    if (error || !data?.signedUrl) {
      toast.error("Couldn't open receipt");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const toggleReminder = async (reminder: ExpenseReminder) => {
    const nowCompleted = !reminder.is_completed;
    const { error } = await supabase
      .from("expense_reminders")
      .update({ is_completed: nowCompleted, completed_at: nowCompleted ? new Date().toISOString() : null })
      .eq("id", reminder.id);
    if (error) {
      toast.error(error.message);
      return;
    }

    // Recurring reminders: completing one immediately schedules the next
    // occurrence so a repeating bill (e.g. "Pay Electricity Bill", monthly)
    // never falls off the list. This is plain client logic, matching how
    // the rest of this table already works (no DB trigger writes to it).
    if (nowCompleted && reminder.is_recurring && reminder.recurrence_interval) {
      const nextDue = advanceDate(reminder.due_date ?? todayISO(), reminder.recurrence_interval);
      const { error: insertError } = await supabase.from("expense_reminders").insert({
        title: reminder.title,
        due_date: nextDue,
        amount: reminder.amount,
        priority: reminder.priority,
        is_recurring: true,
        recurrence_interval: reminder.recurrence_interval,
      });
      if (insertError) {
        toast.error(`Reminder completed, but couldn't schedule the next one: ${insertError.message}`);
      } else {
        toast.success(`Next "${reminder.title}" scheduled for ${formatDate(nextDue)}`);
      }
    }

    loadReminders();
  };

  const visibleReminders = showAllReminders ? reminders : reminders.filter((r) => !r.is_completed).slice(0, 5);

  const openReminders = reminders.filter((r) => !r.is_completed);
  const activeFilters = (categoryFilter !== "all" ? 1 : 0) + (statusFilter !== "all" ? 1 : 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Expenses</h1>
        {isAdmin && (
          <Button onClick={() => setEditingExpense("new")}>
            <Plus className="h-5 w-5" /> Add Expense
          </Button>
        )}
      </div>

      <SectionTiles
        label="Parts of this page"
        value={section}
        onChange={setSection}
        tiles={[
          { value: "list", label: "Expenses", icon: Receipt },
          { value: "bills", label: "Bills to pay", icon: ListTodo, badge: openReminders.length },
          { value: "summary", label: "Summary", icon: PieChart },
        ]}
      />

      {section === "list" && (
        <>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search expenses" aria-label="Search expenses" className="pl-12" />
            </div>
            <Button variant="outline" className="shrink-0" aria-expanded={toolsOpen} onClick={() => setToolsOpen((v) => !v)}>
              <SlidersHorizontal className="h-5 w-5" /> Filter{activeFilters > 0 && ` (${activeFilters})`}
            </Button>
          </div>

          {toolsOpen && (
            <Card className="flex flex-wrap items-end gap-3 p-4">
              <div className="min-w-0 flex-1 basis-52">
                <Label htmlFor="expense-category">Category</Label>
                <Select id="expense-category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="all">All categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <ChoiceButtons
                legend="Paid or not"
                options={{ all: "All", paid: "Paid", pending: "Not paid" }}
                value={statusFilter as "all" | "paid" | "pending"}
                onChange={setStatusFilter}
              />
              <ExportMenu onCsv={exportCsv} onExcel={exportExcel} onPdf={exportPdf} />
            </Card>
          )}

          <FilterChips
            label="Which days"
            value={range}
            onChange={setRange}
            options={[
              { value: "all", label: "All" },
              { value: "today", label: "Today" },
              { value: "week", label: "This week" },
              { value: "month", label: "This month" },
            ]}
          />

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3 dark:border-slate-800">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {filtered.length} expense{filtered.length === 1 ? "" : "s"}
              </p>
              <p className="text-lg font-bold text-slate-900 dark:text-slate-100">{formatCurrency(filteredTotal)}</p>
            </div>

            {loading ? (
              <PageLoader />
            ) : filtered.length === 0 ? (
              <EmptyState
                title="No expenses found"
                description="Press Add Expense to write one down."
                action={
                  isAdmin && (
                    <Button size="sm" onClick={() => setEditingExpense("new")}>
                      <Plus className="h-4 w-4" /> Add Expense
                    </Button>
                  )
                }
              />
            ) : (
              <>
                <div className="hidden xl:block">
                  <Table>
                    <THead>
                      <TR>
                        <TH>Title</TH>
                        <TH>Category</TH>
                        <TH>Amount</TH>
                        <TH>Date</TH>
                        <TH>Method</TH>
                        <TH>Status</TH>
                        <TH></TH>
                      </TR>
                    </THead>
                    <TBody>
                      {filtered.map((e) => (
                        <ExpenseRow
                          key={e.id}
                          expense={e}
                          isAdmin={isAdmin}
                          onEdit={() => setEditingExpense(e)}
                          onDelete={() => setDeletingExpense(e)}
                          onViewReceipt={() => e.receipt_url && viewReceipt(e.receipt_url)}
                        />
                      ))}
                    </TBody>
                  </Table>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 xl:hidden">
                  {filtered.map((e) => (
                    <div key={e.id} className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-900 dark:text-slate-100">{e.title}</p>
                          <p className="truncate text-sm text-slate-600 dark:text-slate-400">{e.category?.name ?? "—"}</p>
                        </div>
                        <p className="shrink-0 font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(e.amount)}</p>
                      </div>
                      <p className="text-[13px] text-slate-500 dark:text-slate-400">
                        {formatDate(e.date)} · {EXPENSE_PAYMENT_METHOD_LABELS[e.payment_method]}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        <Badge tone={expenseStatusTone(e.status)} className="mr-auto">
                          {e.status === "pending" ? "Not paid" : EXPENSE_STATUS_LABELS[e.status]}
                        </Badge>
                        {e.receipt_url && (
                          <Button variant="outline" size="sm" onClick={() => viewReceipt(e.receipt_url!)}>
                            <Paperclip className="h-4 w-4" /> Receipt
                          </Button>
                        )}
                        {isAdmin && <RowActions onEdit={() => setEditingExpense(e)} onDelete={() => setDeletingExpense(e)} />}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>
        </>
      )}

      {section === "bills" && (
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[17px] tracking-[-0.01em] font-bold text-slate-900 dark:text-slate-100">Bills to pay</h2>
            {isAdmin && (
              <Button variant="outline" size="sm" onClick={() => setEditingReminder("new")}>
                <Plus className="h-4 w-4" /> Add bill
              </Button>
            )}
          </div>

          {reminders.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400 dark:text-slate-500">No bills yet. Add one so you do not forget to pay it.</p>
          ) : (
            <>
              <div className="space-y-2">
                {visibleReminders.map((r) => (
                  <div key={r.id} className={cn("rounded-2xl border border-slate-200 p-4 dark:border-slate-700", r.is_completed && "opacity-60")}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className={cn("font-semibold text-slate-900 dark:text-slate-100", r.is_completed && "line-through")}>{r.title}</p>
                        <p className="mt-0.5 text-[13px] text-slate-500 dark:text-slate-400">
                          {[r.due_date && `Pay by ${formatDate(r.due_date)}`, r.is_recurring && `Repeats ${r.recurrence_interval}`]
                            .filter(Boolean)
                            .join(" · ") || "No date"}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {r.amount != null && <p className="font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(r.amount)}</p>}
                        {r.priority !== "medium" && !r.is_completed && (
                          <Badge tone={expensePriorityTone(r.priority)}>{r.priority === "high" ? "Important" : "Not urgent"}</Badge>
                        )}
                      </div>
                    </div>
                    {isAdmin && (
                      <div className="mt-3 flex flex-wrap items-center gap-1">
                        <Button size="sm" variant={r.is_completed ? "outline" : "default"} className="mr-auto" onClick={() => toggleReminder(r)}>
                          {r.is_completed ? <Circle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                          {r.is_completed ? "Not done" : "Done"}
                        </Button>
                        <RowActions onEdit={() => setEditingReminder(r)} onDelete={() => setDeletingReminder(r)} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {(showAllReminders || reminders.length > visibleReminders.length) && (
                <Button variant="outline" className="mt-3 w-full" onClick={() => setShowAllReminders((v) => !v)}>
                  {showAllReminders ? "Show less" : `Show all ${reminders.length}, also the done ones`}
                </Button>
              )}
            </>
          )}
        </Card>
      )}

      {section === "summary" &&
        (loading ? (
          <PageLoader rows={2} />
        ) : (
          <>
            <Card className="divide-y divide-slate-100 px-5 dark:divide-slate-800">
              <FactRow label="Spent today" value={formatCurrency(stats.todayTotal)} />
              <FactRow label="Spent this month" value={formatCurrency(stats.monthTotal)} strong />
              <FactRow
                label="Compared with last month"
                value={`${insights.expenseGrowthPct >= 0 ? "+" : ""}${insights.expenseGrowthPct}%`}
                tone={insights.expenseGrowthPct > 0 ? "bad" : "good"}
              />
              <FactRow label="Usual month" hint="Average of the last 6 months" value={formatCurrency(insights.avgMonthlyExpense)} />
              <FactRow label="Spent this year" value={formatCurrency(stats.yearTotal)} />
              <FactRow
                label="Not paid yet"
                hint={`${stats.pendingCount} expense${stats.pendingCount === 1 ? "" : "s"}`}
                value={formatCurrency(stats.pendingTotal)}
              />
            </Card>

            {insights.unusualAlerts.length > 0 && (
              <div className="space-y-2">
                {insights.unusualAlerts.map((a) => (
                  <div
                    key={a.name}
                    className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-400"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      <strong>{a.name}</strong> is higher than usual this month: {formatCurrency(a.thisMonth)}, usually {formatCurrency(a.average)}.
                    </span>
                  </div>
                ))}
              </div>
            )}
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-[17px] tracking-[-0.01em] font-bold text-slate-900 dark:text-slate-100">Budgets this month</h2>
                {isAdmin && (
                  <Button variant="outline" size="sm" onClick={() => setBudgetsOpen(true)}>
                    <PiggyBank className="h-4 w-4" /> Set budgets
                  </Button>
                )}
              </div>
              {insights.budgetVsActual.length === 0 && (
                <p className="text-sm text-slate-500 dark:text-slate-400">No budgets yet. A budget shows when you spend too much on one thing.</p>
              )}
              <div className="space-y-3">
                {insights.budgetVsActual.map((b) => (
                  <div key={b.category.id}>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm">
                      <span className="min-w-0 truncate font-medium text-slate-700 dark:text-slate-300">{b.category.name}</span>
                      <span
                        className={cn(
                          "flex shrink-0 items-center whitespace-nowrap font-semibold",
                          b.overspent ? "text-rose-600 dark:text-rose-400" : "text-slate-600 dark:text-slate-400",
                        )}
                      >
                        {formatCurrency(b.actual)} of {formatCurrency(b.budget)}
                        {b.overspent && (
                          <Badge tone="red" className="ml-2">
                            Too much
                          </Badge>
                        )}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className={cn("h-full rounded-full transition-all", b.overspent ? "bg-rose-500" : b.pct > 80 ? "bg-amber-500" : "bg-emerald-500")}
                        style={{ width: `${Math.min(b.pct, 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="text-[17px] tracking-[-0.01em] font-bold text-slate-900 dark:text-slate-100">Where the money went this month</h2>
              <div className="mt-1 divide-y divide-slate-100 dark:divide-slate-800">
                <FactRow
                  label="Most"
                  hint={insights.highestCategory?.name ?? "Nothing yet"}
                  value={insights.highestCategory ? formatCurrency(insights.highestCategory.amount) : "—"}
                />
                <FactRow
                  label="Least"
                  hint={insights.lowestCategory?.name ?? "Nothing yet"}
                  value={insights.lowestCategory ? formatCurrency(insights.lowestCategory.amount) : "—"}
                />
                <FactRow label="Most, all time" hint={stats.topCategory} value={stats.topAmount > 0 ? formatCurrency(stats.topAmount) : "—"} />
                {insights.utilityBreakdown.map((u) => (
                  <FactRow key={u.name} label={u.name} value={formatCurrency(u.amount)} />
                ))}
              </div>
            </Card>
          </>
        ))}

      <ExpenseFormDialog
        expense={editingExpense === "new" ? null : editingExpense}
        open={editingExpense !== null}
        onClose={() => setEditingExpense(null)}
        onSaved={loadExpenses}
        categories={categories}
        onCategoriesChanged={loadCategories}
      />
      <DeleteExpenseDialog expense={deletingExpense} onClose={() => setDeletingExpense(null)} onDeleted={loadExpenses} />

      <ReminderFormDialog
        reminder={editingReminder === "new" ? null : editingReminder}
        open={editingReminder !== null}
        onClose={() => setEditingReminder(null)}
        onSaved={loadReminders}
      />
      <DeleteReminderDialog reminder={deletingReminder} onClose={() => setDeletingReminder(null)} onDeleted={loadReminders} />

      <BudgetsDialog open={budgetsOpen} categories={categories} onClose={() => setBudgetsOpen(false)} onSaved={loadCategories} />
    </div>
  );
}

function ExpenseRow({
  expense,
  isAdmin,
  onEdit,
  onDelete,
  onViewReceipt,
}: {
  expense: ExpenseWithCategory;
  isAdmin: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onViewReceipt: () => void;
}) {
  return (
    <TR>
      <TD className="font-medium text-slate-900 dark:text-slate-100">{expense.title}</TD>
      <TD>{expense.category?.name ?? "—"}</TD>
      <TD className="font-semibold">{formatCurrency(expense.amount)}</TD>
      <TD>{formatDate(expense.date)}</TD>
      <TD>{EXPENSE_PAYMENT_METHOD_LABELS[expense.payment_method]}</TD>
      <TD>
        <Badge tone={expenseStatusTone(expense.status)}>{expense.status === "pending" ? "Not paid" : EXPENSE_STATUS_LABELS[expense.status]}</Badge>
      </TD>
      <TD>
        <div className="flex items-center justify-end gap-1">
          {expense.receipt_url && (
            <Button variant="outline" size="sm" onClick={onViewReceipt}>
              <Paperclip className="h-4 w-4" /> Receipt
            </Button>
          )}
          {isAdmin && <RowActions onEdit={onEdit} onDelete={onDelete} />}
        </div>
      </TD>
    </TR>
  );
}
