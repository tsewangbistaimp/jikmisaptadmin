import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { Plus, TextAlignStart } from "lucide-react";
import { cn } from "@/lib/utils";
import { useNavBadges } from "@/hooks/useNavBadges";
import { bottomTabs, type NavItem } from "@/components/layout/nav-items";
import { DURATION, EASE_OUT } from "@/lib/motion";

const tabs: NavItem[] = [...bottomTabs, { to: "/more", label: "More", icon: TextAlignStart }];

export function MobileNav() {
  const badges = useNavBadges();
  const moreBadge = badges["online-bookings"] + badges["service-requests"] + badges["ai-chats"];
  const navigate = useNavigate();
  const location = useLocation();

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
      {/* The red bar has the + button. Bookings has no red bar on a phone, so it gets this one. */}
      {location.pathname === "/bookings" && (
        <motion.button
          onClick={() => navigate("/bookings/new")}
          aria-label="New Booking"
          whileTap={{ scale: 0.97 }}
          whileHover={{ y: -2 }}
          transition={{ duration: DURATION.fast, ease: EASE_OUT }}
          className="fixed bottom-[calc(env(safe-area-inset-bottom)+92px)] right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-brand-500 text-white shadow-[0_6px_20px_rgba(0,0,0,0.22)] md:hidden"
        >
          <Plus className="h-6 w-6" />
        </motion.button>
      )}

      {/* Bottom tab bar — attached to the bottom edge, same as the guest
          website. The open tab is a soft pill with a red circle that slides
          to whichever tab is active, and shows its label. */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 rounded-t-4xl bg-white/84 px-4 pt-3 shadow-[0_0_18px_rgba(0,0,0,0.14)] backdrop-blur-[18px] md:hidden dark:bg-slate-900/90"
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
                      isActive ? "bg-brand-500 text-white" : "text-slate-900 dark:text-slate-100"
                    )}
                  >
                    <tab.icon className="h-[22px] w-[22px]" />
                    {tab.to === "/more" && moreBadge > 0 && (
                      <span className="absolute right-0 top-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#ff8a9b] px-0.5 text-[10px] font-bold text-[#161618]">
                        {moreBadge > 9 ? "9+" : moreBadge}
                      </span>
                    )}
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
        </div>
      </nav>
    </>
  );
}
