import * as React from "react";
import { toast } from "sonner";
import { Bot, Clock, MessageCircle, Power, Wallet } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SectionTiles } from "@/components/ui/choice";
import { Badge } from "@/components/ui/badge";
import { Input, Label } from "@/components/ui/input";
import { PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { cn, formatDate } from "@/lib/utils";
import { daysAgoISO, monthStartISO, nepalDay, nepalDayStart, todayISO } from "@/lib/nepal-time";

// AI Settings (AI assistant, Step 14). Admin only (route is inside AdminRoute,
// and the database only lets admin change ai_settings or read ai_usage).
//   - switch Jikmis Assistant on/off
//   - set the monthly budget (the AI pauses itself when it is used up)
//   - see this month's cost, chats and AI replies, and the last 30 days
//   - set reception hours for night mode (Step 15)
//   - switch the WhatsApp AI on or off (Step 16)

interface Settings {
  enabled: boolean;
  model: string;
  monthly_budget_usd: number;
  alert_at_usd: number;
  reception_opens: string;
  reception_closes: string;
  whatsapp_enabled: boolean;
  updated_at: string;
}

interface DayCost {
  day: string;
  cost: number;
}

const usd = (n: number) => `$${n.toFixed(n > 0 && n < 0.1 ? 4 : 2)}`;

/** All usage rows since a time (paged, so a busy month is still counted fully). */
async function usageSince(sinceIso: string) {
  const rows: { cost_usd: number; created_at: string }[] = [];
  for (let page = 0; page < 50; page++) {
    const { data, error } = await supabase
      .from("ai_usage")
      .select("cost_usd, created_at")
      .gte("created_at", sinceIso)
      .order("created_at")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    rows.push(...(data ?? []).map((r) => ({ cost_usd: Number(r.cost_usd), created_at: r.created_at as string })));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export default function AiSettings() {
  const [settings, setSettings] = React.useState<Settings | null>(null);
  const [budget, setBudget] = React.useState("");
  const [opens, setOpens] = React.useState("08:00");
  const [closes, setCloses] = React.useState("22:00");
  const [loading, setLoading] = React.useState(true);
  const [section, setSection] = React.useState<"switch" | "cost" | "hours">("switch");
  const [allDays, setAllDays] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [monthCost, setMonthCost] = React.useState(0);
  const [monthChats, setMonthChats] = React.useState(0);
  const [monthReplies, setMonthReplies] = React.useState(0);
  const [days, setDays] = React.useState<DayCost[]>([]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const monthStart = nepalDayStart(monthStartISO(todayISO()));
      const thirtyDaysAgo = nepalDayStart(daysAgoISO(29));
      const since = monthStart < thirtyDaysAgo ? monthStart : thirtyDaysAgo;

      const [s, usage, chats, replies] = await Promise.all([
        supabase
          .from("ai_settings")
          .select("enabled, model, monthly_budget_usd, alert_at_usd, reception_opens, reception_closes, whatsapp_enabled, updated_at")
          .maybeSingle(),
        usageSince(since),
        supabase.from("ai_conversations").select("id", { count: "exact", head: true }).gte("created_at", monthStart),
        supabase.from("ai_messages").select("id", { count: "exact", head: true }).eq("sender", "assistant").gte("created_at", monthStart),
      ]);
      if (s.error) throw s.error;
      if (s.data) {
        const row = {
          ...s.data,
          monthly_budget_usd: Number(s.data.monthly_budget_usd),
          alert_at_usd: Number(s.data.alert_at_usd),
        } as Settings;
        setSettings(row);
        setBudget(String(row.monthly_budget_usd));
        setOpens(String(row.reception_opens).slice(0, 5));
        setCloses(String(row.reception_closes).slice(0, 5));
      }
      setMonthCost(usage.filter((u) => new Date(u.created_at) >= new Date(monthStart)).reduce((a, u) => a + u.cost_usd, 0));
      setMonthChats(chats.count ?? 0);
      setMonthReplies(replies.count ?? 0);

      // Last 30 days (Nepal dates), including days with no cost.
      const byDay = new Map<string, number>();
      for (const u of usage) byDay.set(nepalDay(u.created_at), (byDay.get(nepalDay(u.created_at)) ?? 0) + u.cost_usd);
      const list: DayCost[] = [];
      for (let i = 29; i >= 0; i--) {
        const day = daysAgoISO(i);
        list.push({ day, cost: byDay.get(day) ?? 0 });
      }
      setDays(list.reverse());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load AI settings");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const update = async (patch: Partial<Settings>, okText: string) => {
    setSaving(true);
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("ai_settings")
      .update({ ...patch, updated_by: auth.user?.id ?? null })
      .eq("id", true);
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success(okText);
    load();
  };

  const saveBudget = () => {
    const value = Math.round(Number(budget) * 100) / 100;
    if (!Number.isFinite(value) || value <= 0 || value > 1000) {
      return toast.error("Enter a budget between $0.01 and $1000");
    }
    // The warning level is kept at 80% of the budget (the database needs it to be below the budget).
    update({ monthly_budget_usd: value, alert_at_usd: Math.round(value * 80) / 100 }, "Budget saved");
  };

  const saveHours = () => {
    if (!/^\d{2}:\d{2}$/.test(opens) || !/^\d{2}:\d{2}$/.test(closes)) return toast.error("Enter both times");
    if (opens >= closes) return toast.error("Opening time must be before closing time");
    update({ reception_opens: opens, reception_closes: closes }, "Reception hours saved");
  };
  const hoursChanged = !!settings && (opens !== settings.reception_opens.slice(0, 5) || closes !== settings.reception_closes.slice(0, 5));

  if (loading && !settings) return <PageLoader />;
  if (!settings) {
    return <p className="text-sm text-slate-500 dark:text-slate-400">AI settings could not be found.</p>;
  }

  const used = settings.monthly_budget_usd > 0 ? Math.min(1, monthCost / settings.monthly_budget_usd) : 0;
  const paused = monthCost >= settings.monthly_budget_usd;
  const costDays = allDays ? days : days.filter((d) => d.cost > 0);
  const maxDay = Math.max(...days.map((d) => d.cost), 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">AI Settings</h1>
      </div>

      <SectionTiles
        label="Parts of this page"
        value={section}
        onChange={setSection}
        tiles={[
          { value: "switch", label: "On or off", icon: Power },
          { value: "cost", label: "Cost", icon: Wallet },
          { value: "hours", label: "Hours", icon: Clock },
        ]}
      />

      {section === "switch" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="space-y-4 p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-violet-500 dark:text-violet-400" />
                <p className="font-medium text-slate-800 dark:text-slate-200">Website chat AI</p>
              </div>
              <Badge tone={settings.enabled ? (paused ? "amber" : "green") : "slate"}>
                {settings.enabled ? (paused ? "Paused, budget used up" : "On") : "Off"}
              </Badge>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {settings.enabled ? "The AI answers guests in the website chat." : "The website asks guests to write on WhatsApp."}
            </p>
            <Button
              variant={settings.enabled ? "outline" : "default"}
              loading={saving}
              onClick={() => update({ enabled: !settings.enabled }, settings.enabled ? "AI switched off" : "AI switched on")}
            >
              <Power className="h-4 w-4" /> {settings.enabled ? "Switch off" : "Switch on"}
            </Button>
            <p className="text-xs text-slate-400 dark:text-slate-500">Model: {settings.model}</p>
          </Card>

          <Card className="space-y-4 p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <MessageCircle className="h-5 w-5 text-green-600 dark:text-green-400" />
                <p className="font-medium text-slate-800 dark:text-slate-200">WhatsApp AI</p>
              </div>
              <Badge tone={settings.whatsapp_enabled ? (settings.enabled ? "green" : "amber") : "slate"}>
                {settings.whatsapp_enabled ? (settings.enabled ? "On" : "Waiting, website AI is off") : "Off"}
              </Badge>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {settings.whatsapp_enabled ? "The AI answers guests on your WhatsApp business number." : "The AI does not answer WhatsApp messages. They are saved in AI Chats, and staff must answer them."}
            </p>
            <Button
              variant={settings.whatsapp_enabled ? "outline" : "default"}
              loading={saving}
              onClick={() =>
                update({ whatsapp_enabled: !settings.whatsapp_enabled }, settings.whatsapp_enabled ? "WhatsApp AI switched off" : "WhatsApp AI switched on")
              }
            >
              <Power className="h-4 w-4" /> {settings.whatsapp_enabled ? "Switch off" : "Switch on"}
            </Button>
          </Card>
        </div>
      )}

      {section === "cost" && (
        <div className="grid items-start gap-4 md:grid-cols-2">
          <Card className="space-y-4 p-5">
            <p className="font-medium text-slate-800 dark:text-slate-200">Cost this month</p>
            <div>
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">
                  {usd(monthCost)}
                </span>
                <span className="text-slate-500 dark:text-slate-400">of {usd(settings.monthly_budget_usd)} budget</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className={cn("h-full rounded-full", used >= 1 ? "bg-red-500" : used >= 0.8 ? "bg-amber-500" : "bg-green-500")}
                  style={{ width: `${Math.max(used * 100, used > 0 ? 2 : 0)}%` }}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">Chats</p>
                <p className="text-lg font-semibold text-slate-800 dark:text-slate-200">{monthChats}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="text-xs text-slate-500 dark:text-slate-400">AI replies</p>
                <p className="text-lg font-semibold text-slate-800 dark:text-slate-200">{monthReplies}</p>
              </div>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Label>Highest cost a month (US dollars)</Label>
                <Input type="number" min="0.01" max="1000" step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} />
              </div>
              <Button onClick={saveBudget} loading={saving} disabled={Number(budget) === settings.monthly_budget_usd}>
                Save
              </Button>
            </div>
            <p className="text-xs text-slate-400 dark:text-slate-500">When the budget is used up, the AI stops until next month. You can also set a higher budget.</p>
          </Card>
          <Card className="p-5">
            <p className="mb-3 font-medium text-slate-800 dark:text-slate-200">Cost each day</p>
            {costDays.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400">No cost in the last 30 days.</p>}
            <ul className="space-y-2.5">
              {costDays.map((d) => (
                <li key={d.day} className="grid grid-cols-[96px_1fr_64px] items-center gap-3 text-[13px]">
                  <span className="text-slate-500 dark:text-slate-400">{formatDate(d.day)}</span>
                  <div className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    {d.cost > 0 && <div className="h-full rounded-full bg-violet-500" style={{ width: `${Math.max((d.cost / maxDay) * 100, 2)}%` }} />}
                  </div>
                  <span className="text-right tabular-nums text-slate-700 dark:text-slate-300">{usd(d.cost)}</span>
                </li>
              ))}
            </ul>
            <Button variant="outline" className="mt-4 w-full" onClick={() => setAllDays((v) => !v)}>
              {allDays ? "Only days with a cost" : "Show all 30 days"}
            </Button>
          </Card>
        </div>
      )}

      {section === "hours" && (
        <Card className="space-y-3 p-5">
          <div>
            <p className="font-medium text-slate-800 dark:text-slate-200">When is reception open? (Nepal time)</p>
            <p className="text-sm text-slate-500 dark:text-slate-400">When reception is closed, the AI still answers and says when you open.</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label>Opens</Label>
              <Input type="time" value={opens} onChange={(e) => setOpens(e.target.value)} />
            </div>
            <div>
              <Label>Closes</Label>
              <Input type="time" value={closes} onChange={(e) => setCloses(e.target.value)} />
            </div>
            <Button onClick={saveHours} loading={saving} disabled={!hoursChanged}>
              Save hours
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
