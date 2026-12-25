import * as React from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { fetchBooking } from "@/lib/bookings";
import type { BookingWithRelations } from "@/lib/database.types";

/**
 * Opens the booking of a ?highlight=<booking id> link (search, notifications).
 *
 * The id stays in the address. While pages change, the new page is mounted
 * twice for a moment (the fade between pages), so clearing the id in the first
 * one would leave the second with nothing to open. location.key makes a second
 * click on the same link open it again.
 */
export function useLinkedBooking(open: (booking: BookingWithRelations) => void) {
  const [searchParams] = useSearchParams();
  const { key } = useLocation();
  const id = searchParams.get("highlight");
  const openRef = React.useRef(open);
  React.useEffect(() => {
    openRef.current = open;
  });

  React.useEffect(() => {
    if (!id) return;
    let stale = false;
    fetchBooking(id).then((booking) => {
      if (stale) return;
      if (booking) openRef.current(booking);
      else toast.error("Couldn't open that booking. It may have been deleted.");
    });
    return () => {
      stale = true;
    };
  }, [id, key]);
}
