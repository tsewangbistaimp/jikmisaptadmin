import * as React from "react";
import { toast } from "sonner";
import { Bell, BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VAPID_PUBLIC_KEY, getAlertsState, turnOffAlerts, turnOnAlerts, type AlertsState } from "@/lib/push-alerts";

const HELP: Partial<Record<AlertsState, string>> = {
  "needs-home-screen": "To get alerts on this iPhone, open Jikmis Admin from the Home Screen icon.",
  blocked: "Alerts are blocked. Allow notifications for Jikmis Admin in the settings of this phone or browser.",
};

/** Turns guest alerts on or off for this phone or computer. */
export function AlertsButton() {
  const [state, setState] = React.useState<AlertsState | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    const check = () => getAlertsState().then(setState, () => setState("unsupported"));
    check();
    // Staff may come back from the phone's settings.
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);

  if (!VAPID_PUBLIC_KEY || !state || state === "unsupported") return null;
  if (HELP[state]) return <p className="text-xs text-slate-500 dark:text-slate-400">{HELP[state]}</p>;

  const on = state === "on";
  const change = async () => {
    setBusy(true);
    try {
      setState(await (on ? turnOffAlerts() : turnOnAlerts()));
    } catch (err) {
      console.error("Alerts:", err);
      toast.error(on ? "Couldn't turn off alerts. Please try again." : "Couldn't turn on alerts. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button type="button" variant={on ? "ghost" : "outline"} size="sm" className="w-full" disabled={busy} onClick={change}>
      {on ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
      {on ? "Alerts are on · Turn off" : "Turn on alerts"}
    </Button>
  );
}
