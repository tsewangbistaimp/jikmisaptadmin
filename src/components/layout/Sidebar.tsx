import * as React from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { LogOut, ChevronUp, ChevronsLeft, ChevronsRight, Plus } from "lucide-react";
import { cn, initials } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { usePendingOnlineBookingsCount } from "@/hooks/useOnlineBookings";
import { useNewServiceRequestsCount } from "@/hooks/useServiceRequests";
import { useChatsNeedingReceptionCount } from "@/hooks/useAiChats";
import { SortableItem, stepItem, useDragSort } from "@/components/layout/drag-sort";
import { navGroups } from "@/components/layout/nav-items";
import { useZones } from "@/hooks/useCustomLayout";
import { addItem, removeItem, type Zones } from "@/lib/custom-layout";
import { dropdownVariants, SPRING_SOFT } from "@/lib/motion";

const COLLAPSE_KEY = "jikmis-sidebar-collapsed";

const STANDARD_MENU: Zones = Object.fromEntries(navGroups.map((g) => [g.label, g.items.map((item) => item.to)]));
const PAGES = new Map(navGroups.flatMap((g) => g.items.map((item) => [item.to, { ...item, adminOnly: g.adminOnly, group: g.label }] as const)));

// Shared nav row: renders a Framer Motion pill (shared layoutId) behind
// whichever item is currently active, so switching pages slides the
// highlight smoothly to the new item instead of instantly popping there.
// When collapsed, the label is hidden and the row centers its icon —
// `title` on the NavLink still gives a native browser tooltip on hover.
function SidebarNavLink({
  to,
  end,
  onClick,
  icon: Icon,
  label,
  collapsed,
  badgeCount,
}: {
  to: string;
  end?: boolean;
  onClick?: () => void;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  collapsed: boolean;
  badgeCount?: number;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      title={collapsed ? (badgeCount ? `${label} (${badgeCount})` : label) : undefined}
      className={cn(
        "group relative flex items-center gap-3 overflow-hidden rounded-full min-h-11 px-1 py-1 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800",
        collapsed && "justify-center px-0"
      )}
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <motion.span
              layoutId="sidebar-active-pill"
              className="absolute inset-0 rounded-full bg-slate-100 dark:bg-slate-800"
              transition={SPRING_SOFT}
            />
          )}
          <span className={cn("relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors", isActive && "bg-brand-500")}>
            <Icon
              className={cn(
                "h-5 w-5 transition-colors",
                isActive ? "text-white" : "text-slate-500 dark:text-slate-400"
              )}
            />
            {!!badgeCount && collapsed && (
              <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-brand-500 text-[9px] font-bold text-white ring-2 ring-white dark:ring-slate-900">
                {badgeCount > 9 ? "9+" : badgeCount}
              </span>
            )}
          </span>
          {!collapsed && (
            <span
              className={cn(
                "relative z-10 flex flex-1 items-center justify-between truncate pr-3 transition-colors",
                isActive ? "font-bold text-slate-900 dark:text-slate-100" : "text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-slate-100"
              )}
            >
              <span className="truncate">{label}</span>
              {!!badgeCount && (
                <span className="ml-2 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-bold text-white">
                  {badgeCount > 9 ? "9+" : badgeCount}
                </span>
              )}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { isAdmin, profile, signOut } = useAuth();
  const pendingOnlineBookings = usePendingOnlineBookingsCount();
  const newServiceRequests = useNewServiceRequestsCount();
  const chatsNeedingReception = useChatsNeedingReceptionCount();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const { zones, setZones, editing } = useZones("menu", STANDARD_MENU);
  const sort = useDragSort(zones, setZones);
  const [savedCollapsed, setCollapsed] = React.useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(COLLAPSE_KEY) === "1";
  });

  // The menu is always wide while it is being changed, so there is room for the buttons.
  const collapsed = savedCollapsed && !editing;

  const isAllowed = (to: string) => isAdmin || !PAGES.get(to)?.adminOnly;
  const inMenu = new Set(Object.values(zones).flat());
  const removedPages = [...PAGES.values()].filter((page) => !inMenu.has(page.to) && isAllowed(page.to));

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      const next = !c;
      window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      return next;
    });
    setMenuOpen(false);
  };

  return (
    <motion.div
      animate={{ width: collapsed ? 84 : 256 }}
      transition={{ duration: 0.22, ease: "easeInOut" }}
      className="relative flex h-full shrink-0 flex-col overflow-hidden border-r border-transparent bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
    >
      <div className={cn("flex items-center gap-2.5 px-5 py-5", collapsed && "justify-center px-2")}>
        {!collapsed && (
          <div className="min-w-0">
            <p className="truncate text-[17px] font-extrabold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">JIKMISAPARTMENT</p>
            <p className="text-xs leading-tight text-slate-400 dark:text-slate-500">Front Desk</p>
          </div>
        )}
        {collapsed && (
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-600 text-xs font-bold text-white">
            JA
          </div>
        )}
      </div>

      {profile && (
        <div
          className={cn(
            "mx-3 mb-2 flex items-center gap-3 rounded-2xl bg-slate-50 px-3 py-3 dark:bg-slate-800/60",
            collapsed && "mx-2 justify-center px-0"
          )}
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-600 text-sm font-semibold text-white">
            {initials(profile.full_name)}
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight text-slate-900 dark:text-slate-100">Hello, {profile.full_name.split(" ")[0]}</p>
              <p className="truncate text-xs leading-tight text-slate-400 dark:text-slate-500">{profile.username}</p>
            </div>
          )}
        </div>
      )}

      <nav className="flex-1 space-y-5 overflow-y-auto overflow-x-hidden scrollbar-thin px-3 py-2" {...(editing && sort.areaProps)}>
        {navGroups.filter((g) => !g.adminOnly || isAdmin).map((group) => {
          const shown = zones[group.label].filter(isAllowed);
          if (shown.length === 0 && !editing) return null;
          return (
            <div key={group.label} data-sort-zone={group.label}>
              {!collapsed && (
                <p className="px-4 pb-1.5 text-[13px] font-semibold text-slate-400 dark:text-slate-500">
                  {group.label}
                </p>
              )}
              <div className="space-y-0.5">
                {shown.map((to) => {
                  const item = PAGES.get(to)!;
                  const link = (
                    <SidebarNavLink
                      key={to}
                      to={to}
                      end={item.end}
                      onClick={onNavigate}
                      icon={item.icon}
                      label={item.label}
                      collapsed={collapsed}
                      badgeCount={
                        item.badgeKey === "online-bookings"
                          ? pendingOnlineBookings
                          : item.badgeKey === "service-requests"
                          ? newServiceRequests
                          : item.badgeKey === "ai-chats"
                          ? chatsNeedingReception
                          : undefined
                      }
                    />
                  );
                  if (!editing) return link;
                  return (
                    <SortableItem
                      key={to}
                      sort={sort}
                      zone={group.label}
                      id={to}
                      label={item.label}
                      compact
                      onMove={(step) => setZones(stepItem(zones, group.label, shown, to, step))}
                      // The Dashboard stays: it is where the menu is changed.
                      onRemove={to === "/" ? undefined : () => setZones(removeItem(zones, group.label, to))}
                    >
                      {link}
                    </SortableItem>
                  );
                })}
                {shown.length === 0 && (
                  <p
                    className={cn(
                      "rounded-2xl border-2 border-dashed px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400",
                      sort.spot?.zone === group.label ? "border-brand-500" : "border-slate-200 dark:border-slate-700"
                    )}
                  >
                    Drag a page here
                  </p>
                )}
              </div>
            </div>
          );
        })}
        {editing && removedPages.length > 0 && (
          <div>
            <p className="px-4 pb-1.5 text-[13px] font-semibold text-slate-400 dark:text-slate-500">Add to menu</p>
            <div className="space-y-0.5">
              {removedPages.map((page) => (
                <button
                  key={page.to}
                  type="button"
                  aria-label={`Add ${page.label}`}
                  onClick={() => setZones(addItem(zones, page.group, page.to))}
                  className="flex min-h-11 w-full items-center gap-3 rounded-full px-1 py-1 text-left text-sm font-semibold text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center">
                    <Plus className="h-5 w-5 text-brand-600 dark:text-brand-400" />
                  </span>
                  <span className="truncate">{page.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </nav>

      <div className="relative border-t border-slate-100 p-3 dark:border-slate-800">
        <button
          onClick={() => setMenuOpen((v) => !v)}
          title={collapsed ? profile?.full_name : undefined}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-2xl px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800",
            collapsed && "justify-center px-0"
          )}
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white">
            {initials(profile?.full_name ?? "?")}
          </div>
          {!collapsed && (
            <>
              <div className="min-w-0 flex-1 text-left">
                <p className="truncate text-sm font-medium leading-tight text-slate-900 dark:text-slate-100">{profile?.full_name}</p>
                <p className="text-xs capitalize leading-tight text-slate-400 dark:text-slate-500">{profile?.role}</p>
              </div>
              <ChevronUp className={cn("h-4 w-4 text-slate-400 dark:text-slate-500 transition-transform", menuOpen && "rotate-180")} />
            </>
          )}
        </button>

        <AnimatePresence>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <motion.div
                variants={dropdownVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                style={{ transformOrigin: "bottom" }}
                className={cn(
                  "absolute bottom-full z-20 mb-2 rounded-2xl border border-slate-100 bg-white p-1.5 shadow-xl dark:border-slate-800 dark:bg-slate-900",
                  collapsed ? "left-2 w-48" : "left-3 right-3"
                )}
              >
                <button
                  onClick={toggleCollapsed}
                  className="flex w-full items-center gap-2 min-h-11 rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
                  {collapsed ? "Expand sidebar" : "Collapse sidebar"}
                </button>
                <button
                  onClick={async () => {
                    await signOut();
                    navigate("/login");
                  }}
                  className="flex w-full items-center gap-2 min-h-11 rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-4 w-4" />
                  Log out
                </button>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
