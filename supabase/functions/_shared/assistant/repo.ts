// Database access for Jikmis Assistant (AI assistant, Step 2).
//
// Uses the service-role client on purpose: the ai_* tables have no browser
// write access (see migration 20261213040000_ai_assistant_tables.sql).

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { AiSettings, Conversation, StoredMessage } from "./chat.ts";
import { UNREADABLE_PREFIX, type WhatsAppChatRepo } from "./whatsapp_chat.ts";
import type { KnowledgeItem } from "./prompt.ts";
import type { Room, StayPrice } from "./tools.ts";
import type { RoomVideo } from "./media.ts";
import type { DocumentInfo } from "./documents.ts";
import type { GuestRequest, NewServiceRequest } from "./requests.ts";
import type { StaffReply } from "./handover.ts";
import { type BookingForCheck, type BookingSummary, FAILED_CHECK_NOTE } from "./booking.ts";

const USAGE_PAGE = 1000;

export function supabaseChatRepo(db: SupabaseClient): WhatsAppChatRepo {
  return {
    async getSettings(): Promise<AiSettings | null> {
      const { data, error } = await db
        .from("ai_settings")
        .select("enabled, model, monthly_budget_usd, reception_opens, reception_closes, whatsapp_enabled")
        .maybeSingle();
      if (error) throw new Error("Could not load AI settings");
      if (!data) return null;
      return {
        enabled: data.enabled === true,
        model: String(data.model),
        monthly_budget_usd: Number(data.monthly_budget_usd),
        reception_opens: typeof data.reception_opens === "string" ? data.reception_opens : undefined,
        reception_closes: typeof data.reception_closes === "string" ? data.reception_closes : undefined,
        whatsapp_enabled: data.whatsapp_enabled === true,
      };
    },

    async findWebsiteConversation(tokenHash: string): Promise<Conversation | null> {
      const { data, error } = await db
        .from("ai_conversations")
        .select("id, mode, verified_booking_id")
        .eq("channel", "website")
        .eq("website_token_hash", tokenHash)
        .maybeSingle();
      if (error) throw new Error("Could not load the chat");
      return data ? { id: data.id, mode: data.mode, verified_booking_id: data.verified_booking_id ?? null } : null;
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
      // The database returns at most 1,000 rows at a time, so a busy month is
      // read in pages. Otherwise the budget would miss everything after that.
      let sum = 0;
      for (let from = 0;; from += USAGE_PAGE) {
        const { data, error } = await db
          .from("ai_usage")
          .select("cost_usd")
          .gte("created_at", sinceIso)
          .order("created_at")
          .order("id")
          .range(from, from + USAGE_PAGE - 1);
        if (error) throw new Error("Could not read AI usage");
        for (const r of data ?? []) sum += Number(r.cost_usd ?? 0);
        if (!data || data.length < USAGE_PAGE) return sum;
      }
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
        // System notes (like failed booking checks) are not part of the chat history.
        .neq("sender", "system")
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
      // Only Public + On items. Guests-only items: guestsOnlyKnowledge(), after the booking check.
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

    // ---- Live room data (Step 4): the same table and functions the website uses ----

    async listRooms(): Promise<Room[]> {
      const { data, error } = await db
        .from("rooms")
        .select("id, room_number, room_type, price, status")
        .order("room_number");
      if (error) throw new Error("Could not load rooms");
      return (data ?? []).map((r) => ({ ...r, price: Number(r.price) })) as Room[];
    },

    async isRoomFree(roomId: string, checkIn: string, checkOut: string): Promise<boolean> {
      const { data, error } = await db.rpc("is_room_range_available", {
        p_room_id: roomId,
        p_check_in: checkIn,
        p_check_out: checkOut,
      });
      if (error) throw new Error("Could not check availability");
      return data === true;
    },

    async stayPrice(roomId: string, checkIn: string, checkOut: string): Promise<StayPrice> {
      const { data, error } = await db.rpc("calculate_booking_price", {
        p_room_id: roomId,
        p_check_in: checkIn,
        p_check_out: checkOut,
      });
      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row) throw new Error("Could not calculate the price");
      return {
        nights: Number(row.nights),
        pricing_method: String(row.pricing_method),
        total_amount: Number(row.total_amount),
      };
    },

    // ---- Guest booking check (Step 6): read-only, one booking at a time ----

    async findBookingForCheck(bookingNumber: string): Promise<BookingForCheck | null> {
      const { data, error } = await db
        .from("bookings")
        .select("id, guests(phone)")
        .eq("booking_number", bookingNumber)
        .maybeSingle();
      if (error) throw new Error("Could not check the booking");
      if (!data) return null;
      const guest = Array.isArray(data.guests) ? data.guests[0] : data.guests;
      return { id: data.id, phone: (guest as { phone?: string | null } | null)?.phone ?? null };
    },

    async bookingSummary(bookingId: string): Promise<BookingSummary | null> {
      const { data, error } = await db
        .from("bookings")
        .select(
          "booking_number, check_in, check_out, nights, guest_count, booking_status, payment_status, " +
            "total_amount, advance_paid, remaining_balance, guests(full_name), rooms(room_number, room_type)",
        )
        .eq("id", bookingId)
        .maybeSingle();
      if (error) throw new Error("Could not load the booking");
      if (!data) return null;
      // deno-lint-ignore no-explicit-any
      const row = data as any;
      const guest = Array.isArray(row.guests) ? row.guests[0] : row.guests;
      const room = Array.isArray(row.rooms) ? row.rooms[0] : row.rooms;
      return {
        booking_number: String(row.booking_number),
        guest_name: String(guest?.full_name ?? ""),
        room_number: String(room?.room_number ?? ""),
        room_type: String(room?.room_type ?? ""),
        check_in: String(row.check_in),
        check_out: String(row.check_out),
        nights: Number(row.nights),
        guest_count: Number(row.guest_count),
        booking_status: String(row.booking_status),
        payment_status: String(row.payment_status),
        total_amount: Number(row.total_amount),
        advance_paid: Number(row.advance_paid),
        // A called-off booking owes nothing, even after a refund.
        remaining_balance: ["cancelled", "rejected", "expired"].includes(String(row.booking_status))
          ? 0
          : Number(row.remaining_balance),
      };
    },

    async countFailedChecksSince(conversationId: string, sinceIso: string): Promise<number> {
      const { count, error } = await db
        .from("ai_messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conversationId)
        .eq("sender", "system")
        .eq("content", FAILED_CHECK_NOTE)
        .gte("created_at", sinceIso);
      if (error) throw new Error("Could not count booking checks");
      return count ?? 0;
    },

    async recordFailedCheck(conversationId: string): Promise<void> {
      const { error } = await db
        .from("ai_messages")
        .insert({ conversation_id: conversationId, sender: "system", content: FAILED_CHECK_NOTE });
      if (error) throw new Error("Could not save the booking check");
    },

    async setVerifiedBooking(conversationId: string, bookingId: string): Promise<void> {
      const { error } = await db
        .from("ai_conversations")
        .update({ verified_booking_id: bookingId, verified_at: new Date().toISOString() })
        .eq("id", conversationId);
      if (error) throw new Error("Could not save the booking check");
    },

    async guestsOnlyKnowledge(): Promise<KnowledgeItem[]> {
      const { data, error } = await db
        .from("knowledge_items")
        .select("title, category, content")
        .eq("is_active", true)
        .eq("visibility", "guests_only")
        .order("category")
        .order("sort_order")
        .order("title");
      if (error) throw new Error("Could not load AI Knowledge");
      return (data ?? []) as KnowledgeItem[];
    },

    // ---- Room videos (Step 8): On videos linked to a room, Media page order ----

    async roomVideos(): Promise<RoomVideo[]> {
      const { data, error } = await db
        .from("media_items")
        .select("title, file_url, sort_order, rooms(room_number, room_type)")
        .eq("is_active", true)
        .eq("media_type", "video")
        .not("room_id", "is", null)
        .order("sort_order");
      if (error) throw new Error("Could not load room videos");
      // deno-lint-ignore no-explicit-any
      return ((data ?? []) as any[])
        .map((row) => {
          const room = Array.isArray(row.rooms) ? row.rooms[0] : row.rooms;
          return room
            ? {
              title: String(row.title),
              file_url: String(row.file_url),
              room_number: String(room.room_number),
              room_type: String(room.room_type),
            }
            : null;
        })
        .filter((v): v is RoomVideo => v !== null);
    },

    // ---- PDFs (Step 10): On PDFs from the Documents page ----

    async activeDocuments(): Promise<DocumentInfo[]> {
      const { data, error } = await db
        .from("documents")
        .select("title, description, visibility, storage_bucket, storage_path, content_text")
        .eq("is_active", true)
        .order("sort_order")
        .order("title");
      if (error) throw new Error("Could not load documents");
      return (data ?? []) as DocumentInfo[];
    },

    async documentLink(doc: DocumentInfo, expiresInSeconds: number): Promise<string | null> {
      // The bucket must match Who can get it (the database checks this too).
      if (doc.visibility === "public" && doc.storage_bucket === "documents-public") {
        return db.storage.from("documents-public").getPublicUrl(doc.storage_path).data.publicUrl;
      }
      if (doc.visibility === "guests_only" && doc.storage_bucket === "documents-private") {
        const { data, error } = await db.storage.from("documents-private").createSignedUrl(doc.storage_path, expiresInSeconds);
        if (error || !data) return null;
        return data.signedUrl;
      }
      return null;
    },

    // ---- Service requests (Step 12): added by the AI for a verified guest ----

    async createServiceRequest(row: NewServiceRequest): Promise<number> {
      const { data: booking, error: bErr } = await db
        .from("bookings")
        .select("room_id")
        .eq("id", row.booking_id)
        .maybeSingle();
      if (bErr || !booking) throw new Error("Could not load the booking");
      const { data, error } = await db
        .from("service_requests")
        .insert({ ...row, room_id: booking.room_id ?? null, source: "ai" })
        .select("request_no")
        .single();
      if (error || !data) throw new Error("Could not save the request");
      return Number(data.request_no);
    },

    async countAiRequestsSince(bookingId: string, sinceIso: string): Promise<number> {
      const { count, error } = await db
        .from("service_requests")
        .select("id", { count: "exact", head: true })
        .eq("booking_id", bookingId)
        .eq("source", "ai")
        .gte("created_at", sinceIso);
      if (error) throw new Error("Could not count requests");
      return count ?? 0;
    },

    async requestsForBooking(bookingId: string, limit: number): Promise<GuestRequest[]> {
      const { data, error } = await db
        .from("service_requests")
        .select("request_no, title, status, created_at")
        .eq("booking_id", bookingId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw new Error("Could not load requests");
      return (data ?? []).map((r) => ({ ...r, request_no: Number(r.request_no) })) as GuestRequest[];
    },

    // ---- WhatsApp (Step 16) ----

    async findWhatsAppConversation(phone: string): Promise<Conversation | null> {
      const { data, error } = await db
        .from("ai_conversations")
        .select("id, mode, verified_booking_id")
        .eq("channel", "whatsapp")
        .eq("whatsapp_phone", phone)
        .neq("mode", "closed")
        .maybeSingle();
      if (error) throw new Error("Could not load the chat");
      return data ? { id: data.id, mode: data.mode, verified_booking_id: data.verified_booking_id ?? null } : null;
    },

    async createWhatsAppConversation(phone: string): Promise<Conversation> {
      const { data, error } = await db
        .from("ai_conversations")
        .insert({ channel: "whatsapp", whatsapp_phone: phone })
        .select("id, mode")
        .single();
      if (!error && data) return { id: data.id, mode: data.mode };
      // Another message from the same number started the chat a moment ago
      // (one open WhatsApp chat per number): use that one.
      if (error?.code === "23505") {
        const existing = await this.findWhatsAppConversation(phone);
        if (existing) return existing;
      }
      throw new Error("Could not start the chat");
    },

    async countNewWhatsAppConversationsSince(sinceIso: string): Promise<number> {
      const { count, error } = await db
        .from("ai_conversations")
        .select("id", { count: "exact", head: true })
        .eq("channel", "whatsapp")
        .gte("created_at", sinceIso);
      if (error) throw new Error("Could not count chats");
      return count ?? 0;
    },

    async saveWhatsAppGuestMessage(
      conversationId: string,
      content: string,
      whatsappMessageId: string,
      isAudio: boolean,
    ): Promise<boolean> {
      const { error } = await db
        .from("ai_messages")
        .insert({
          conversation_id: conversationId,
          sender: "guest",
          content,
          whatsapp_message_id: whatsappMessageId,
          ...(isAudio ? { audio_status: "saving" } : {}),
        });
      if (!error) return true;
      if (error.code === "23505") return false; // Meta sent the same message again
      throw new Error("Could not save the message");
    },

    async saveWhatsAppReply(conversationId: string, content: string): Promise<string> {
      const { data, error } = await db
        .from("ai_messages")
        .insert({ conversation_id: conversationId, sender: "assistant", content, delivery_status: "sending" })
        .select("id")
        .single();
      if (error || !data) throw new Error("Could not save the reply");
      return data.id;
    },

    async isNewestGuestText(conversationId: string, whatsappMessageId: string): Promise<boolean> {
      const { data, error } = await db
        .from("ai_messages")
        .select("whatsapp_message_id")
        .eq("conversation_id", conversationId)
        .eq("sender", "guest")
        .not("content", "like", `${UNREADABLE_PREFIX}%`)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error("Could not load messages");
      return !data || data.whatsapp_message_id === whatsappMessageId;
    },

    // ---- Reception takes over (Step 13) ----

    async markNeedsHuman(conversationId: string): Promise<void> {
      // Only sets the time the first time, so the oldest waiting chat stays first.
      const { error } = await db
        .from("ai_conversations")
        .update({ needs_human: true, needs_human_at: new Date().toISOString() })
        .eq("id", conversationId)
        .eq("needs_human", false);
      if (error) throw new Error("Could not mark the chat");
    },

    async staffMessagesSince(conversationId: string, afterIso: string | null, limit: number): Promise<StaffReply[]> {
      let q = db
        .from("ai_messages")
        .select("content, created_at")
        .eq("conversation_id", conversationId)
        .eq("sender", "staff")
        .order("created_at", { ascending: true })
        .limit(limit);
      if (afterIso) q = q.gt("created_at", afterIso);
      const { data, error } = await q;
      if (error) throw new Error("Could not load replies");
      return (data ?? []) as StaffReply[];
    },
  };
}
