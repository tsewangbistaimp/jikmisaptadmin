// The ticks on the AI Chats page: what happened to each message we sent on
// WhatsApp (ai_messages.delivery_status). Used by whatsapp-webhook and
// whatsapp-staff-reply with the service-role key.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { DeliveryStatus, StatusPatch } from "./whatsapp_webhook.ts";

export type SendOutcome = { ok: true; messageId?: string } | { ok: false; error: string };

/** Saves how sending went: accepted by WhatsApp, or refused and why. */
export async function saveSendOutcome(db: SupabaseClient, messageId: string, r: SendOutcome): Promise<void> {
  const { error } = await db
    .from("ai_messages")
    .update(
      r.ok
        ? { delivery_status: "sent", whatsapp_message_id: r.messageId ?? null }
        : { delivery_status: "failed", delivery_error: r.error.slice(0, 500) },
    )
    .eq("id", messageId);
  if (error) throw new Error("Could not save the message status");
}

/** Saves a report from WhatsApp on the chat message it belongs to. Returns
 *  false if there was nothing to change (another kind of message, or the
 *  message already has a later status). */
export async function applyChatStatus(
  db: SupabaseClient,
  whatsappMessageId: string,
  patch: StatusPatch,
  allowedFrom: (DeliveryStatus | null)[],
): Promise<boolean> {
  const { data, error } = await db
    .from("ai_messages")
    .update({
      delivery_status: patch.delivery_status,
      ...(patch.failure_reason ? { delivery_error: patch.failure_reason.slice(0, 500) } : {}),
    })
    .eq("whatsapp_message_id", whatsappMessageId)
    .in("sender", ["assistant", "staff"])
    .in("delivery_status", ["sending", ...allowedFrom.filter((v) => v !== null)])
    .select("conversation_id");
  if (error) throw new Error("Could not save the message status");
  if (!data || data.length === 0) return false;
  if (patch.delivery_status === "failed") {
    // The guest never got it, so reception should know.
    await db
      .from("ai_conversations")
      .update({ needs_human: true, needs_human_at: new Date().toISOString() })
      .eq("id", data[0].conversation_id)
      .eq("needs_human", false);
  }
  return true;
}
