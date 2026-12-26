import * as React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { Search, Bell, Plus, LogIn, LogOut, Wallet, Inbox, Moon, Sun, Globe } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { supabase } from "@/lib/supabase";
import { GlobalSearch } from "@/components/layout/GlobalSearch";
import { PAGE_SEARCH, usePageSearch } from "@/components/layout/page-search";
import { initials, formatDate, todayISO, cn } from "@/lib/utils";
import { addDaysISO, nepalHour } from "@/lib/nepal-time";
import { LIVE_STATUSES, REQUEST_STATUSES } from "@/lib/money";
import { fetchAll } from "@/lib/fetch-all";
import {
  PAYMENT_DUE_LOOKAHEAD_DAYS,
  buildStaffNotifications,
  loadReadIds,
  saveReadIds,
  type NotificationBooking,
  type StaffNotification,
  type StaffNotificationType,
} from "@/lib/staff-notifications";
import { SPRING_SNAPPY, dropdownVariants, staggerContainer, staggerItem } from "@/lib/motion";

function useGreeting() {
  return React.useMemo(() => {
    const hour = nepalHour();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }, []);
}

const NOTIFICATION_ICONS: Record<StaffNotificationType, { icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  online_booking: { icon: Globe, tone: "bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400" },
  payment_review: { icon: Wallet, tone: "bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400" },
  payment_due: { icon: Wallet, tone: "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400" },
  checkout_overdue: { icon: LogOut, tone: "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400" },
  checkin: { icon: LogIn, tone: "bg-green-50 text-green-600 dark:bg-green-500/15 dark:text-green-400" },
  checkout: { icon: LogOut, tone: "bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400" },
};

const NOTIFICATION_SECTIONS = [
  { key: "attention", label: "Needs attention" },
  { key: "today", label: "Today" },
] as const;

export function Topbar() {
  const { profile } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const greeting = useGreeting();
  const { pathname } = useLocation();
  const pageSearch = usePageSearch();
  const pageSearchLabel = PAGE_SEARCH[pathname];
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const [notifications, setNotifications] = React.useState<StaffNotification[]>([]);
  const [notificationsFailed, setNotificationsFailed] = React.useState(false);
  const [readIds, setReadIds] = React.useState<Set<string>>(new Set());
  const firstName = profile?.full_name?.split(" ")[0] ?? "there";
  // On a phone, Bookings has its own title and round buttons instead of the red bar, like the mobile app.
  const ownHeader = pathname === "/bookings";
  const seenPendingRef = React.useRef<Set<string> | null>(null);

  const loadNotifications = React.useCallback(async () => {
    const today = todayISO();
    let rows: NotificationBooking[];
    try {
      rows = await fetchAll<NotificationBooking>((from, to) =>
        supabase
          .from("bookings")
          .select(
            "id, booking_number, check_in, check_out, booking_status, total_amount, remaining_balance, guest:guests(full_name), room:rooms(room_number, room_type)"
          )
          // Requests to review, everyone who is here or late to leave, and
          // whoever left today.
          .or(
            `booking_status.in.(${REQUEST_STATUSES.join(",")}),and(booking_status.in.(${LIVE_STATUSES.join(",")}),check_in.lte.${addDaysISO(today, PAYMENT_DUE_LOOKAHEAD_DAYS)}),and(booking_status.eq.checked_out,check_out.eq.${today})`
          )
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to)
      );
    } catch {
      setNotificationsFailed(true);
      return;
    }
    setNotificationsFailed(false);
    setNotifications(buildStaffNotifications(rows, today));
    const pendingRows = rows.filter((b) => b.booking_status === "pending_approval");

    // Popup toast for genuinely new pending requests only (tracked via a ref
    // so re-fetches triggered by unrelated changes — e.g. a payment recorded
    // elsewhere — don't re-toast requests already seen in this session).
    const seen = seenPendingRef.current;
    const currentIds = new Set(pendingRows.map((b) => b.id));
    if (seen) {
      pendingRows
        .filter((b) => !seen.has(b.id))
        .forEach((b) => {
          toast.custom(() => (
            <button
              onClick={() => {
                navigate(`/online-bookings?highlight=${b.id}`);
              }}
              className="flex w-full items-start gap-3 rounded-2xl border border-transparent bg-white p-4 text-left shadow-xl dark:border-slate-800 dark:bg-slate-900"
            >
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
                <Globe className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">New Online Booking Request</span>
                <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400">
                  {b.guest?.full_name ?? "Guest"} · {b.room?.room_type ?? "Room"} · {formatDate(b.check_in)} → {formatDate(b.check_out)}
                </span>
              </span>
            </button>
          ));
        });
    }
    seenPendingRef.current = currentIds;
  }, [navigate]);

  React.useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  // Live refresh + popup: any change to bookings (a new website request, an
  // approval/rejection, a payment, a checkout) re-evaluates notifications
  // instantly for whoever has the dashboard open.
  React.useEffect(() => {
    const channel = supabase
      .channel("topbar-notifications-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => loadNotifications())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadNotifications]);

  const staffId = profile?.id ?? "";
  React.useEffect(() => setReadIds(loadReadIds(staffId)), [staffId]);

  const count = notifications.filter((n) => !readIds.has(n.id)).length;

  // Only ids still on the list are kept, so the saved marks never pile up.
  const markRead = (ids: string[]) => {
    const wanted = new Set([...readIds, ...ids]);
    const next = new Set(notifications.map((n) => n.id).filter((id) => wanted.has(id)));
    setReadIds(next);
    saveReadIds(staffId, next);
  };

  const openNotification = (n: StaffNotification) => {
    markRead([n.id]);
    setNotifOpen(false);
    navigate(n.href);
  };

  return (
    <>
      <header
        className={cn(
          "sticky top-0 z-30 flex flex-wrap items-center gap-x-3 gap-y-4 rounded-b-4xl bg-brand-500 px-4 pb-5 pt-4 text-white md:px-6 xl:flex-nowrap xl:py-4",
          ownHeader && "max-md:hidden"
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-white text-lg font-bold">
            {initials(profile?.full_name ?? "?").slice(0, 1)}
          </div>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-[13px] text-white">{greeting}</p>
            <p className="truncate text-lg font-extrabold tracking-[-0.02em] text-white">{firstName}</p>
          </div>
        </div>

        {pageSearchLabel && (
          <label className="order-last flex h-14 basis-full items-center gap-3 rounded-full border border-white/60 bg-white/12 px-5 text-white focus-within:border-white focus-within:ring-2 focus-within:ring-white/50 md:hidden">
            <Search className="h-5 w-5 shrink-0" />
            <input
              value={pageSearch.query}
              onChange={(e) => pageSearch.setQuery(e.target.value)}
              placeholder={pageSearchLabel}
              aria-label={pageSearchLabel}
              className="min-w-0 flex-1 bg-transparent text-base text-white placeholder:text-white focus:outline-none"
            />
          </label>
        )}
        <motion.button
          onClick={() => setSearchOpen(true)}
          aria-label="Search"
          whileTap={{ scale: 0.98 }}
          transition={{ duration: 0.12 }}
          className={cn(
            "order-last flex h-14 min-w-0 basis-full items-center gap-3 rounded-full border border-white/60 bg-white/12 px-5 text-base text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white xl:order-none xl:h-12 xl:basis-96",
            pageSearchLabel && "max-md:hidden"
          )}
        >
          <Search className="h-5 w-5 shrink-0" />
          <span className="truncate">Search…</span>
          <kbd className="ml-auto hidden rounded-md border border-white/50 px-1.5 py-0.5 text-[10px] font-medium text-white md:inline">⌘K</kbd>
        </motion.button>

        <div className="flex shrink-0 items-center gap-2">
          <motion.button
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.94 }}
            transition={{ duration: 0.12 }}
            className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={theme}
                initial={{ opacity: 0, rotate: -90, scale: 0.6 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 90, scale: 0.6 }}
                transition={{ duration: 0.15 }}
                className="flex"
              >
                {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
              </motion.span>
            </AnimatePresence>
          </motion.button>

          <Link
            to="/bookings/new"
            aria-label="New Booking"
            title="New Booking"
            className="flex h-12 w-12 shrink-0 items-center justify-center gap-2 rounded-full bg-white text-sm font-semibold text-[#161618] transition-[scale,background-color] hover:bg-brand-50 active:scale-[0.94] sm:w-auto sm:px-5 dark:hover:bg-slate-200"
          >
            <Plus className="h-5 w-5" />
            <span className="hidden sm:inline">New Booking</span>
          </Link>

          <div className="relative">
            <motion.button
              onClick={() => {
                if (!notifOpen) loadNotifications();
                setNotifOpen((v) => !v);
              }}
              title={count > 0 ? `${count} new notifications` : "No new notifications"}
              aria-label={count > 0 ? `${count} new notifications` : "No new notifications"}
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.94 }}
              transition={{ duration: 0.12 }}
              className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
            >
              <Bell className="h-5 w-5" />
              <AnimatePresence>
                {count > 0 && (
                  <motion.span
                    key={count}
                    initial={{ scale: 0, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0, opacity: 0 }}
                    transition={SPRING_SNAPPY}
                    className="absolute right-1.5 top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white text-[10px] font-bold text-[#ae3a33]"
                  >
                    {count > 9 ? "9+" : count}
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>

            <AnimatePresence>
              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} />
                  <motion.div
                    variants={dropdownVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    style={{ transformOrigin: "top right" }}
                    className="absolute right-0 top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-3xl border border-transparent bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-4 dark:border-slate-800">
                      <p className="text-lg font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">Notifications</p>
                      {count > 0 && (
                        <button
                          type="button"
                          onClick={() => markRead(notifications.map((n) => n.id))}
                          className="text-xs font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
                        >
                          Mark all as read
                        </button>
                      )}
                    </div>

                    {notificationsFailed && (
                      <div className="flex items-center justify-between gap-2 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                        <span>Couldn't load the latest notifications.</span>
                        <button type="button" className="font-semibold underline" onClick={() => loadNotifications()}>
                          Try again
                        </button>
                      </div>
                    )}
                    {notifications.length === 0 ? (
                      !notificationsFailed && (
                        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                          <Inbox className="h-6 w-6 text-slate-300 dark:text-slate-600" />
                          <p className="text-sm text-slate-400 dark:text-slate-500">Nothing needs your attention right now.</p>
                        </div>
                      )
                    ) : (
                      <motion.div
                        variants={staggerContainer(30)}
                        initial="initial"
                        animate="animate"
                        className="max-h-96 overflow-y-auto scrollbar-thin"
                      >
                        {NOTIFICATION_SECTIONS.map(({ key, label }) => {
                          const items = notifications.filter((n) => n.section === key);
                          if (items.length === 0) return null;
                          return (
                            <section key={key} aria-label={label}>
                              <p className="bg-slate-50 px-4 py-1.5 text-xs font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                {label} ({items.length})
                              </p>
                              {items.map((n) => {
                                const { icon: Icon, tone } = NOTIFICATION_ICONS[n.type];
                                const unread = !readIds.has(n.id);
                                return (
                                  <motion.button
                                    key={n.id}
                                    variants={staggerItem}
                                    onClick={() => openNotification(n)}
                                    className="flex w-full items-start gap-3 border-b border-slate-50 px-4 py-3 text-left last:border-b-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800"
                                  >
                                    <div className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", tone)}>
                                      <Icon className="h-4 w-4" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className={cn("truncate text-sm text-slate-800 dark:text-slate-200", unread ? "font-semibold" : "font-normal")}>{n.title}</p>
                                      <p className="truncate text-xs text-slate-400 dark:text-slate-500">{n.subtitle}</p>
                                    </div>
                                    {unread && (
                                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500">
                                        <span className="sr-only">Not read</span>
                                      </span>
                                    )}
                                  </motion.button>
                                );
                              })}
                            </section>
                          );
                        })}
                      </motion.div>
                    )}
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
