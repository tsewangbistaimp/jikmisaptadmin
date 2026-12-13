import * as React from "react";
import { supabase } from "@/lib/supabase";

/** How often the "new requests" number is refreshed (AI assistant, Step 12). */
const REFRESH_MS = 60_000;

/**
 * Number of service requests still marked "New" (nobody has picked them up).
 * Shown as a red number on the Service Requests menu item. Refreshes every
 * minute and when the tab gets focus (the table is not on realtime).
 */
export function useNewServiceRequestsCount() {
  const [count, setCount] = React.useState(0);

  const load = React.useCallback(async () => {
    const { count: c, error } = await supabase
      .from("service_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "new");
    if (!error) setCount(c ?? 0);
  }, []);

  React.useEffect(() => {
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [load]);

  return count;
}
