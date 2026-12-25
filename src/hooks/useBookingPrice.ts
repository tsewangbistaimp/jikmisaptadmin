import * as React from "react";
import { supabase } from "@/lib/supabase";
import type { BookingPriceQuote } from "@/lib/database.types";

/** Live price preview from the shared public.calculate_booking_price() RPC —
 *  the same function the database uses to authoritatively price every
 *  booking (guest website requests, and this dashboard's own reception
 *  bookings). This hook exists so New Booking / Edit Booking never
 *  reimplement the daily-vs-monthly-rate rule in JS; they just ask the
 *  database what today's rate would be for a room + date range. */
export function useBookingPrice(roomId: string | undefined, checkIn: string, checkOut: string) {
  const [quote, setQuote] = React.useState<BookingPriceQuote | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    // Never leave the price of other dates on screen while the new one loads.
    setQuote(null);
    setFailed(false);
    if (!roomId || !checkIn || !checkOut || checkOut <= checkIn) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    supabase
      .rpc("calculate_booking_price", { p_room_id: roomId, p_check_in: checkIn, p_check_out: checkOut })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setFailed(true);
        } else {
          const row = Array.isArray(data) ? data[0] : data;
          setQuote((row as BookingPriceQuote) ?? null);
        }
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId, checkIn, checkOut, attempt]);

  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  return { quote, loading, failed, retry };
}
