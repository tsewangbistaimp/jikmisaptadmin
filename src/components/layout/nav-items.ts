import type * as React from "react";
import {
  LayoutDashboard,
  PlusCircle,
  CalendarCheck,
  BedDouble,
  Users,
  Globe,
  ConciergeBell,
  BrushCleaning,
  ReceiptText,
  Wallet,
  ChartColumn,
  Calculator,
  TrendingUp,
  MessagesSquare,
  BookOpen,
  Images,
  FileText,
  Settings,
  Bot,
  BookUser,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  badgeKey?: "online-bookings" | "service-requests" | "ai-chats";
}

export interface NavGroup {
  label: string;
  adminOnly?: boolean;
  items: NavItem[];
}

/** Every page in the menu, in the same groups as the mobile app. The computer and phone menus both use this list, so no page can be missing from one of them. */
export const navGroups: NavGroup[] = [
  {
    label: "Front desk",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
      { to: "/bookings/new", label: "New Booking", icon: PlusCircle },
      { to: "/bookings", label: "Bookings", icon: CalendarCheck, end: true },
      { to: "/rooms", label: "Rooms", icon: BedDouble },
      { to: "/guests", label: "Guests", icon: Users },
    ],
  },
  {
    label: "Bookings and service",
    items: [
      { to: "/online-bookings", label: "Online Bookings", icon: Globe, badgeKey: "online-bookings" },
      { to: "/services", label: "Services", icon: ConciergeBell },
      { to: "/service-requests", label: "Service Requests", icon: BrushCleaning, badgeKey: "service-requests" },
      { to: "/service-contacts", label: "Service Contacts", icon: BookUser },
    ],
  },
  {
    label: "Money",
    items: [
      { to: "/transactions", label: "Transactions", icon: ReceiptText },
      { to: "/expenses", label: "Expenses", icon: Wallet },
      { to: "/reports", label: "Reports", icon: ChartColumn },
      { to: "/loan-calculator", label: "Loan Calculator", icon: Calculator },
      { to: "/investment-tools", label: "Investment Tools", icon: TrendingUp },
    ],
  },
  {
    label: "AI",
    items: [
      { to: "/ai-chats", label: "AI Chats", icon: MessagesSquare, badgeKey: "ai-chats" },
      { to: "/ai-knowledge", label: "AI Knowledge", icon: BookOpen },
    ],
  },
  {
    label: "Files",
    items: [
      { to: "/media", label: "Photos and Videos", icon: Images },
      { to: "/documents", label: "Documents", icon: FileText },
    ],
  },
  {
    label: "Admin",
    adminOnly: true,
    items: [
      { to: "/settings/users", label: "Settings & Staff", icon: Settings },
      { to: "/settings/ai", label: "AI Settings", icon: Bot },
    ],
  },
];

/** The phone's bottom bar. New Booking is the + button, and every other page is on the More page. */
export const bottomTabs = navGroups[0].items.filter((item) => item.to !== "/bookings/new");
export const moreGroups = navGroups.slice(1);
