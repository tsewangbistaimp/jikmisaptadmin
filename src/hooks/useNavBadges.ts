import { usePendingOnlineBookingsCount } from "@/hooks/useOnlineBookings";
import { useNewServiceRequestsCount } from "@/hooks/useServiceRequests";
import { useChatsNeedingReceptionCount } from "@/hooks/useAiChats";

/** How many things wait on each page of the menu. */
export function useNavBadges() {
  return {
    "online-bookings": usePendingOnlineBookingsCount(),
    "service-requests": useNewServiceRequestsCount(),
    "ai-chats": useChatsNeedingReceptionCount(),
  };
}
