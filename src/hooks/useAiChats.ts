import * as React from "react";
import { supabase } from "@/lib/supabase";

/** Backup check while the live connection works, in case an update is missed. */
const BACKUP_MS = 60_000;
/** One message changes several rows at once: wait this long, then load once. */
const GATHER_MS = 150;

/**
 * Calls onChange as soon as a chat changes (Supabase Realtime, the same live
 * connection the Bookings pages use).
 *   - conversationId: only new messages in this chat. Leave it out to follow
 *     every chat.
 *   - offlineMs: how often to check while there is no live connection.
 * It also calls onChange each time the connection (re)starts and when staff
 * come back to the tab, so nothing sent in between is missed.
 *
 * onChange must be stable (useCallback). The first load is the caller's job.
 */
export function useLiveChats(onChange: () => void, offlineMs: number, conversationId?: string) {
  // The menu exists twice (computer and phone), so every use needs its own channel name.
  const instanceId = React.useId();

  React.useEffect(() => {
    let backup: number | undefined;
    let gather: number | undefined;

    const changed = () => {
      window.clearTimeout(gather);
      gather = window.setTimeout(onChange, GATHER_MS);
    };
    const checkEvery = (ms: number) => {
      window.clearInterval(backup);
      backup = window.setInterval(onChange, ms);
    };

    checkEvery(offlineMs);
    const channel = supabase
      .channel(`ai-chats-live-${conversationId ?? "all"}-${instanceId}`)
      .on(
        "postgres_changes",
        conversationId
          ? { event: "*", schema: "public", table: "ai_messages", filter: `conversation_id=eq.${conversationId}` }
          : { event: "*", schema: "public", table: "ai_conversations" },
        changed,
      )
      .subscribe((status) => {
        const live = status === "SUBSCRIBED";
        checkEvery(live ? BACKUP_MS : offlineMs);
        if (live) changed();
      });
    window.addEventListener("focus", changed);

    return () => {
      window.clearInterval(backup);
      window.clearTimeout(gather);
      window.removeEventListener("focus", changed);
      supabase.removeChannel(channel);
    };
  }, [onChange, offlineMs, conversationId, instanceId]);
}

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
  }, [load]);
  useLiveChats(load, 30_000);

  return count;
}
