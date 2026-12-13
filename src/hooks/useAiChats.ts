import * as React from "react";
import { supabase } from "@/lib/supabase";

/** How often the "chats waiting for reception" number is refreshed (AI assistant, Step 13). */
const REFRESH_MS = 30_000;

/**
 * Number of AI chats marked "Needs reception": the guest asked for a person,
 * or wrote while reception had the chat and nobody has answered yet.
 * Shown as a red number on the AI Chats menu item.
 */
export function useChatsNeedingReceptionCount() {
  const [count, setCount] = React.useState(0);

  const load = React.useCallback(async () => {
    const { count: c, error } = await supabase
      .from("ai_conversations")
      .select("id", { count: "exact", head: true })
      .eq("needs_human", true);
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
