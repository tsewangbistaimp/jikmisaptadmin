// Supabase Edge Function: whatsapp-staff-reply
//
// AI assistant, Step 16: reception's reply to a WhatsApp chat on the AI
// Chats page. The admin panel calls it with the staff member's login:
//   { "conversation_id": "...", "text": "Your taxi is booked for 9 AM.",
//     "client_id": "<a new key for each reply>" }
// Or a form with conversation_id, client_id and the recording as "voice"
// (../_shared/whatsapp_staff_voice.ts).
// The rules live in ../_shared/whatsapp_staff_reply.ts. Reading the chat and
// saving the reply run AS the staff member (so the database's own staff
// checks apply); only sending to WhatsApp and saving the delivery status use
// the server keys.
//
// Deploy:  npx supabase functions deploy whatsapp-staff-reply
//          (no --no-verify-jwt: only logged-in users may call it)
// Secrets: the existing WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID,
//          WHATSAPP_API_VERSION. SUPABASE_URL, SUPABASE_ANON_KEY and
//          SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { createWhatsAppClient, readWhatsAppConfig } from "../_shared/whatsapp.ts";
import { saveSendOutcome } from "../_shared/whatsapp_delivery.ts";
import { readStaffVoice, sendStaffVoice, STAFF_VOICE_TEXT, type StaffVoice } from "../_shared/whatsapp_staff_voice.ts";
import { handleStaffWhatsAppReply, type StaffReplyRepo } from "../_shared/whatsapp_staff_reply.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const authHeader = req.headers.get("Authorization");
    if (!url || !anonKey || !serviceRoleKey) return json({ error: "Not configured" }, 500);
    if (!authHeader) return json({ error: "Please log in again." }, 401);

    let config;
    try {
      config = readWhatsAppConfig();
    } catch {
      return json({ error: "WhatsApp is not set up on the server." }, 500);
    }

    let body: { conversation_id?: unknown; text?: unknown; client_id?: unknown };
    let voice: StaffVoice | null = null;
    try {
      if (req.headers.get("Content-Type")?.startsWith("multipart/form-data")) {
        const form = await req.formData();
        const file = form.get("voice");
        if (!(file instanceof File)) return json({ error: "Invalid request" }, 400);
        const read = readStaffVoice(new Uint8Array(await file.arrayBuffer()));
        if ("error" in read) return json({ error: read.error }, 400);
        voice = read;
        // Without a key a second try could send it twice.
        body = { conversation_id: form.get("conversation_id"), client_id: form.get("client_id"), text: STAFF_VOICE_TEXT };
      } else {
        body = await req.json();
      }
    } catch {
      return json({ error: "Invalid request" }, 400);
    }

    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    const asStaff = createClient(url, anonKey, { ...opts, global: { headers: { Authorization: authHeader } } });
    const server = createClient(url, serviceRoleKey, opts);

    const repo: StaffReplyRepo = {
      async chatInfo(id) {
        const { data, error } = await asStaff
          .from("ai_conversations")
          .select("channel, whatsapp_phone, mode")
          .eq("id", id)
          .maybeSingle();
        if (error) return null;
        return data;
      },
      async lastGuestMessageAt(id) {
        const { data } = await asStaff
          .from("ai_messages")
          .select("created_at")
          .eq("conversation_id", id)
          .eq("sender", "guest")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        return data?.created_at ?? null;
      },
      async saveStaffReply(id, text, clientId) {
        const { data, error } = await asStaff
          .rpc("staff_send_whatsapp_message", { p_conversation_id: id, p_content: text, p_client_id: clientId })
          .single<{ message_id: string; is_new: boolean; delivery_status: string | null; delivery_error: string | null }>();
        if (error || !data) return { ok: false, error: error?.message || "Could not save the reply." };
        return {
          ok: true,
          reply: {
            messageId: data.message_id,
            isNew: data.is_new,
            status: data.delivery_status,
            error: data.delivery_error,
          },
        };
      },
      saveOutcome: (messageId, outcome) => saveSendOutcome(server, messageId, outcome),
    };

    const client = createWhatsAppClient(config);
    const result = await handleStaffWhatsAppReply(body ?? {}, repo, async (to, text, messageId) => {
      if (voice) {
        return await sendStaffVoice(to, voice, { conversationId: String(body.conversation_id), messageId }, {
          store: async (path, bytes, type) => {
            const { error } = await server.storage.from("chat-audio").upload(path, bytes, { contentType: type });
            if (error) throw new Error("could not store the recording");
          },
          saveAudio: async (id, record) => {
            const { error } = await server.from("ai_messages").update(record).eq("id", id);
            if (error) throw new Error("could not update the message");
          },
          upload: (bytes, type, filename) => client.uploadAudio(bytes, type, filename),
          send: (phone, mediaId, voiceNote) => client.sendAudio(phone, mediaId, voiceNote),
        });
      }
      const r = await client.sendText(to, text);
      return r.ok ? { ok: true, messageId: r.messageId } : { ok: false, error: r.error.message };
    });
    return json(result.status === 200 ? { status: "ok" } : { error: result.error }, result.status);
  } catch (err) {
    console.error("whatsapp-staff-reply:", err instanceof Error ? err.message : typeof err);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
