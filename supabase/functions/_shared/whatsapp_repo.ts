// Database and storage for the WhatsApp sender (../_shared/whatsapp_send.ts).
// Shared by the whatsapp-send-invoice and esewa-verify Edge Functions.
// Moved here unchanged from whatsapp-send-invoice/index.ts (Stage 6).
//
// Uses the service-role client on purpose: notification_log and the invoices
// bucket have no browser write access.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { ClaimRow, FinishPatch, LoadedBooking, SendRepo } from "./whatsapp_send.ts";

export function supabaseRepo(db: SupabaseClient): SendRepo {
  return {
    async loadBooking(bookingId: string): Promise<LoadedBooking | null> {
      const { data: b, error } = await db
        .from("bookings")
        .select(
          "id, booking_number, booking_status, check_in, check_out, total_amount, discount, tax, guest_id, " +
            "guest:guests(id, full_name, phone, whatsapp_consent), room:rooms(room_number, room_type)",
        )
        .eq("id", bookingId)
        .maybeSingle();
      if (error) throw new Error("Could not load the booking");
      // deno-lint-ignore no-explicit-any
      const row = b as any;
      if (!row || !row.guest || !row.room) return null;

      const [{ data: addOns, error: addOnError }, { data: transactions, error: txError }] = await Promise.all([
        db.from("booking_services").select("name, unit_price, quantity").eq("booking_id", bookingId),
        db
          .from("transactions")
          .select("id, amount, transaction_type, notes, created_at, payment_method")
          .eq("booking_id", bookingId)
          .order("created_at", { ascending: true }),
      ]);
      if (addOnError || txError) throw new Error("Could not load the booking's charges or payments");

      return {
        booking: {
          id: row.id,
          booking_number: row.booking_number,
          booking_status: row.booking_status,
          check_in: row.check_in,
          check_out: row.check_out,
          total_amount: row.total_amount,
          discount: row.discount,
          tax: row.tax,
          guest_id: row.guest_id,
        },
        guest: {
          id: row.guest.id,
          full_name: row.guest.full_name,
          phone: row.guest.phone,
          whatsapp_consent: row.guest.whatsapp_consent === true,
        },
        room: { room_number: row.room.room_number, room_type: row.room.room_type },
        addOns: addOns ?? [],
        transactions: transactions ?? [],
      };
    },

    async countRecentWhatsApp(bookingId: string, sinceIso: string): Promise<number> {
      const { count, error } = await db
        .from("notification_log")
        .select("id", { count: "exact", head: true })
        .eq("booking_id", bookingId)
        .eq("channel", "whatsapp")
        .gte("created_at", sinceIso);
      if (error) throw new Error("Could not check recent messages");
      return count ?? 0;
    },

    async countInvoices(bookingId: string): Promise<number> {
      const { count, error } = await db
        .from("notification_log")
        .select("id", { count: "exact", head: true })
        .eq("booking_id", bookingId)
        .eq("channel", "whatsapp")
        .not("invoice_path", "is", null);
      if (error) throw new Error("Could not count invoices");
      return count ?? 0;
    },

    async claim(row: ClaimRow): Promise<{ id: string } | "duplicate"> {
      const { data, error } = await db.from("notification_log").insert(row).select("id").single();
      if (error) {
        if (error.code === "23505") return "duplicate";
        throw new Error("Could not record the message");
      }
      return { id: data.id };
    },

    async finish(notificationId: string, patch: FinishPatch): Promise<void> {
      const { error } = await db.from("notification_log").update(patch).eq("id", notificationId);
      if (error) console.error("whatsapp: could not update notification", notificationId);
    },

    async saveInvoice(path: string, pdf: Uint8Array): Promise<{ ok: boolean }> {
      const { error } = await db.storage
        .from("invoices")
        .upload(path, new Blob([pdf.slice().buffer as ArrayBuffer], { type: "application/pdf" }), {
          contentType: "application/pdf",
          upsert: true,
        });
      if (error) console.error("whatsapp: invoice upload failed");
      return { ok: !error };
    },
  };
}
