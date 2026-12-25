import * as React from "react";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutDashboard,
  ClipboardList,
  DoorClosed,
  Users,
  Menu,
  Plus,
  LogOut,
  X,
  Moon,
  Sun,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { usePendingOnlineBookingsCount } from "@/hooks/useOnlineBookings";
import { useNewServiceRequestsCount } from "@/hooks/useServiceRequests";
import { useChatsNeedingReceptionCount } from "@/hooks/useAiChats";
import { navGroups } from "@/components/layout/nav-items";
import { backdropFade, DURATION, EASE_OUT, sheetVariants } from "@/lib/motion";

const tabs = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/bookings", label: "Bookings", icon: ClipboardList },
  { to: "/rooms", label: "Rooms", icon: DoorClosed },
  { to: "/guests", label: "Guests", icon: Users },
];

export function MobileNav() {
  const { isAdmin, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const pendingOnlineBookings = usePendingOnlineBookingsCount();
  const newServiceRequests = useNewServiceRequestsCount();
  const chatsNeedingReception = useChatsNeedingReceptionCount();
  const moreBadge = pendingOnlineBookings + newServiceRequests + chatsNeedingReception;
  const badges = { "online-bookings": pendingOnlineBookings, "service-requests": newServiceRequests, "ai-chats": chatsNeedingReception };
  // The four pages in the bottom bar and the + button are not repeated here.
  const moreGroups = navGroups
    .filter((g) => !g.adminOnly || isAdmin)
    .map((g) => ({ ...g, items: g.items.filter((item) => item.to !== "/bookings/new" && !tabs.some((t) => t.to === item.to)) }))
    .filter((g) => g.items.length > 0);
  const navigate = useNavigate();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = React.useState(false);

  // Hide the bottom nav and FAB on the New Booking form: it's a long,
  // input-heavy page, and fixed-position chrome at the bottom fights with
  // the on-screen keyboard opening/closing as the receptionist tabs through
  // fields, which is what caused the page to visibly "jump" while typing
  // or scrolling. A dedicated full-screen task flow doesn't need quick nav
  // shortcuts anyway.
  const hideChrome = location.pathname.startsWith("/bookings/new");
  if (hideChrome) return null;

  return (
    <>
      {/* Floating Action Button */}
      <motion.button
        onClick={() => navigate("/bookings/new")}
        aria-label="New Booking"
        whileTap={{ scale: 0.97 }}
        whileHover={{ y: -2 }}
        transition={{ duration: DURATION.fast, ease: EASE_OUT }}
        className="fixed bottom-[calc(env(safe-area-inset-bottom)+92px)] right-4 z-40 flex h-14 w-14 items-center justify-center brand-fill rounded-full text-white md:hidden"
      >
        <Plus className="h-6 w-6" />
      </motion.button>

      {/* Bottom tab bar — attached to the bottom edge, same as the guest
          website. The open tab is a soft pill with a red circle that slides
          to whichever tab is active, and shows its label. */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 rounded-t-4xl border-t border-slate-200/70 bg-white/88 px-4 pt-3 shadow-[0_-8px_32px_rgba(0,0,0,0.12)] backdrop-blur-[18px] md:hidden dark:border-white/8 dark:bg-slate-900/88"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
      >
        <div className="mx-auto flex max-w-[520px] items-center justify-between">
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={tab.to} end={tab.end} aria-label={tab.label} className="relative flex h-11 min-w-11 items-center rounded-full">
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="mobile-nav-active-pill"
                      transition={{ duration: DURATION.normal, ease: EASE_OUT }}
                      className="absolute inset-0 rounded-full bg-slate-100 dark:bg-slate-800"
                    />
                  )}
                  <motion.span
                    whileTap={{ scale: 0.97 }}
                    transition={{ duration: DURATION.fast }}
                    className={cn(
                      "relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors",
                      isActive ? "brand-fill text-white" : "text-slate-900 dark:text-slate-100"
                    )}
                  >
                    <tab.icon className="h-[22px] w-[22px]" />
                  </motion.span>
                  {isActive && (
                    <span className="relative z-10 whitespace-nowrap pl-2 pr-4 text-sm font-extrabold text-slate-900 max-[359px]:hidden dark:text-slate-100">
                      {tab.label}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
          <button onClick={() => setMoreOpen(true)} aria-label="More" className="relative flex h-11 w-11 items-center justify-center rounded-full">
            <motion.span
              whileTap={{ scale: 0.97 }}
              transition={{ duration: DURATION.fast }}
              className="relative flex h-full w-full items-center justify-center text-slate-900 dark:text-slate-100"
            >
              <Menu className="h-[22px] w-[22px]" />
              {!!moreBadge && (
                <span className="absolute right-0 top-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-500 px-0.5 text-[10px] font-bold text-white">
                  {moreBadge > 9 ? "9+" : moreBadge}
                </span>
              )}
            </motion.span>
          </button>
        </div>
      </nav>

      {/* "More" sheet */}
      <AnimatePresence>
        {moreOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <motion.div
              variants={backdropFade}
              initial="initial"
              animate="animate"
              exit="exit"
              className="absolute inset-0 bg-black/50"
              onClick={() => setMoreOpen(false)}
            />
            <motion.div
              variants={sheetVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-4xl bg-white p-2 pb-4 dark:border dark:border-slate-800 dark:bg-slate-900"
              style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
            >
              <div className="flex items-center justify-between px-3 py-3">
                <p className="text-[22px] font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">More</p>
                <button onClick={() => setMoreOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700">
                  <X className="h-5 w-5 text-slate-900 dark:text-slate-100" />
                </button>
              </div>

              {moreGroups.map((group) => (
                <div key={group.label} className="pb-3">
                  <p className="px-4 pb-1 text-[13px] font-semibold text-slate-500 dark:text-slate-400">{group.label}</p>
                  <div className="grid grid-cols-2 gap-x-1">
                    {group.items.map((item) => (
                      <MoreLink
                        key={item.to}
                        to={item.to}
                        label={item.label}
                        icon={item.icon}
                        badgeCount={item.badgeKey && badges[item.badgeKey]}
                        onClick={() => setMoreOpen(false)}
                      />
                    ))}
                  </div>
                </div>
              ))}

              <button
                onClick={toggleTheme}
                className="flex min-h-13 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-[15px] font-semibold text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
                {theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              </button>

              <button
                onClick={async () => {
                  setMoreOpen(false);
                  await signOut();
                  navigate("/login");
                }}
                className="flex min-h-13 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-[15px] font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
              >
                <LogOut className="h-5 w-5" />
                Log out
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}

function MoreLink({
  to,
  label,
  icon: Icon,
  onClick,
  badgeCount,
}: {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  badgeCount?: number;
}) {
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={({ isActive }) =>
        cn(
          "flex min-h-13 items-center gap-2.5 rounded-2xl px-4 py-2 text-[15px] font-semibold leading-tight",
          isActive
            ? "bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-400"
            : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
        )
      }
    >
      <Icon className="h-5 w-5 shrink-0" />
      <span className="flex-1">{label}</span>
      {!!badgeCount && (
        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-semibold text-white">
          {badgeCount > 9 ? "9+" : badgeCount}
        </span>
      )}
    </NavLink>
  );
}
