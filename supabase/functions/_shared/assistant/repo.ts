// Database access for Jikmis Assistant (AI assistant, Step 2).
//
// Uses the service-role client on purpose: the ai_* tables have no browser
// write access (see migration 20261213040000_ai_assistant_tables.sql).

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { AiSettings, ChatRepo, Conversation, StoredMessage } from "./chat.ts";
import type { KnowledgeItem } from "./prompt.ts";

export function supabaseChatRepo(db: SupabaseClient): ChatRepo {
  return {
    async getSettings(): Promise<AiSettings | null> {
      const { data, error } = await db
        .from("ai_settings")
        .select("enabled, model, monthly_budget_usd")
        .maybeSingle();
      if (error) throw new Error("Could not load AI settings");
      if (!data) return null;
      return {
        enabled: data.enabled === true,
        model: String(data.model),
        monthly_budget_usd: Number(data.monthly_budget_usd),
      };
    },

    async findWebsiteConversation(tokenHash: string): Promise<Conversation | null> {
      const { data, error } = await db
        .from("ai_conversations")
        .select("id, mode")
        .eq("channel", "website")
        .eq("website_token_hash", tokenHash)
        .maybeSingle();
      if (error) throw new Error("Could not load the chat");
      return data ? { id: data.id, mode: data.mode } : null;
    },

    async createWebsiteConversation(tokenHash: string): Promise<Conversation> {
      const { data, error } = await db
        .from("ai_conversations")
        .insert({ channel: "website", website_token_hash: tokenHash })
        .select("id, mode")
        .single();
      if (error || !data) throw new Error("Could not start the chat");
      return { id: data.id, mode: data.mode };
    },

    async countNewConversationsSince(sinceIso: string): Promise<number> {
      const { count, error } = await db
        .from("ai_conversations")
        .select("id", { count: "exact", head: true })
        .eq("channel", "website")
        .gte("created_at", sinceIso);
      if (error) throw new Error("Could not count chats");
      return count ?? 0;
    },

    async countGuestMessagesSince(conversationId: string, sinceIso: string): Promise<number> {
      const { count, error } = await db
        .from("ai_messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conversationId)
        .eq("sender", "guest")
        .gte("created_at", sinceIso);
      if (error) throw new Error("Could not count messages");
      return count ?? 0;
    },

    async spentUsdSince(sinceIso: string): Promise<number> {
      // A few hundred rows a month at most, so summing here is fine.
      const { data, error } = await db.from("ai_usage").select("cost_usd").gte("created_at", sinceIso);
      if (error) throw new Error("Could not read AI usage");
      return (data ?? []).reduce((sum, r) => sum + Number(r.cost_usd ?? 0), 0);
    },

    async saveMessage(conversationId: string, sender: StoredMessage["sender"], content: string): Promise<void> {
      const { error } = await db.from("ai_messages").insert({ conversation_id: conversationId, sender, content });
      if (error) throw new Error("Could not save the message");
    },

    async recentMessages(conversationId: string, limit: number): Promise<StoredMessage[]> {
      const { data, error } = await db
        .from("ai_messages")
        .select("sender, content")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw new Error("Could not load messages");
      return (data ?? []).reverse() as StoredMessage[];
    },

    async saveUsage(row): Promise<void> {
      const { error } = await db.from("ai_usage").insert(row);
      if (error) throw new Error("Could not save AI usage");
    },

    async touchConversation(conversationId: string): Promise<void> {
      const { error } = await db
        .from("ai_conversations")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", conversationId);
      if (error) throw new Error("Could not update the chat");
    },

    async publicKnowledge(): Promise<KnowledgeItem[]> {
      // Only Public + On items. Guests-only items wait for the guest check (Step 6).
      const { data, error } = await db
        .from("knowledge_items")
        .select("title, category, content")
        .eq("is_active", true)
        .eq("visibility", "public")
        .order("category")
        .order("sort_order")
        .order("title");
      if (error) throw new Error("Could not load AI Knowledge");
      return (data ?? []) as KnowledgeItem[];
    },
  };
}
