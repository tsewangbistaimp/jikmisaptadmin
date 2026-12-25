import type * as React from "react";
import {
  LayoutDashboard,
  PlusCircle,
  ClipboardList,
  CreditCard,
  DoorClosed,
  Users,
  Sparkles,
  Settings,
  Receipt,
  BarChart3,
  Globe,
  Calculator,
  Building2,
  Images,
  BookOpen,
  FileText,
  ConciergeBell,
  MessagesSquare,
  Bot,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  badgeKey?: "online-bookings" | "service-requests" | "ai-chats";
}

/** Every page in the menu. The computer and phone menus both use this list, so no page can be missing from one of them. */
export const navGroups: { label: string; adminOnly?: boolean; items: NavItem[] }[] = [
  {
    label: "Front desk",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
      { to: "/bookings/new", label: "New Booking", icon: PlusCircle },
      { to: "/bookings", label: "Bookings", icon: ClipboardList, end: true },
      { to: "/online-bookings", label: "Online Bookings", icon: Globe, badgeKey: "online-bookings" },
      { to: "/guests", label: "Guests", icon: Users },
      { to: "/service-requests", label: "Service Requests", icon: ConciergeBell, badgeKey: "service-requests" },
    ],
  },
  {
    label: "Rooms and services",
    items: [
      { to: "/rooms", label: "Rooms", icon: DoorClosed },
      { to: "/services", label: "Services", icon: Sparkles },
    ],
  },
  {
    label: "Money",
    items: [
      { to: "/transactions", label: "Transactions", icon: CreditCard },
      { to: "/expenses", label: "Expenses", icon: Receipt },
      { to: "/reports", label: "Reports", icon: BarChart3 },
    ],
  },
  {
    label: "Website and AI",
    items: [
      { to: "/ai-chats", label: "AI Chats", icon: MessagesSquare, badgeKey: "ai-chats" },
      { to: "/ai-knowledge", label: "AI Knowledge", icon: BookOpen },
      { to: "/media", label: "Photos and Videos", icon: Images },
      { to: "/documents", label: "Documents", icon: FileText },
    ],
  },
  {
    label: "Calculators",
    items: [
      { to: "/loan-calculator", label: "Loan Calculator", icon: Calculator },
      { to: "/investment-tools", label: "Investment Tools", icon: Building2 },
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
