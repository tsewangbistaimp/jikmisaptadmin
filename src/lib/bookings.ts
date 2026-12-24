import { supabase } from "@/lib/supabase";
import type { BookingWithRelations } from "@/lib/database.types";

/** One booking with its guest and room, fresh from the database. Null when it can't be loaded. */
export async function fetchBooking(id: string): Promise<BookingWithRelations | null> {
  const { data } = await supabase.from("bookings").select("*, guest:guests(*), room:rooms(*)").eq("id", id).maybeSingle();
  return (data as BookingWithRelations | null) ?? null;
}
