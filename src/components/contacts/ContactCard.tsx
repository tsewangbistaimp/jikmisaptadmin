import type * as React from "react";
import {
  AirVent,
  Armchair,
  BrickWall,
  BrushCleaning,
  Building2,
  Droplets,
  Hammer,
  Handshake,
  MessageCircle,
  PaintRoller,
  Phone,
  Refrigerator,
  Store,
  Wifi,
  Wrench,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, RowIcon } from "@/components/ui/card";
import { toWhatsAppNumber } from "@/components/bookings/PaymentReminderDialog";
import { cn } from "@/lib/utils";
import type { ServiceContactWithRelations } from "@/lib/database.types";

/** The picture of each category. The names are saved in contact_categories.icon. */
const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  plumber: Droplets,
  electrician: Zap,
  carpenter: Hammer,
  cooling: AirVent,
  internet: Wifi,
  maintenance: Wrench,
  building: Building2,
  painter: PaintRoller,
  cleaning: BrushCleaning,
  hardware: BrickWall,
  furniture: Armchair,
  appliance: Refrigerator,
  trader: Store,
};

export const categoryIcon = (icon: string | undefined) => CATEGORY_ICONS[icon ?? ""] ?? Handshake;

/** The photo or logo, or the picture of the category. */
export function ContactPicture({ contact: c, photo, large }: { contact: ServiceContactWithRelations; photo?: string; large?: boolean }) {
  const size = large ? "h-16 w-16" : "h-12 w-12";
  if (photo) return <img src={photo} alt="" className={cn("shrink-0 rounded-full bg-slate-100 object-cover dark:bg-slate-800", size)} />;
  return <RowIcon icon={categoryIcon(c.category?.icon)} className={size} />;
}

/** The Call and WhatsApp buttons. WhatsApp shows only when a WhatsApp number is saved. */
export function ContactButtons({ contact: c, className }: { contact: ServiceContactWithRelations; className?: string }) {
  const whatsApp = toWhatsAppNumber(c.whatsapp);
  const soft = cn(
    buttonVariants({ variant: "ghost", size: "sm" }),
    "min-w-0 bg-slate-100 px-3 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 [&>svg]:shrink-0",
  );
  return (
    <div className={cn("grid gap-2", whatsApp && "grid-cols-2", className)}>
      <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call ${c.name}`} className={soft}>
        <Phone className="h-4 w-4" /> Call
      </a>
      {whatsApp && (
        <a href={`https://wa.me/${whatsApp}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${c.name}`} className={soft}>
          <MessageCircle className="h-4 w-4" /> WhatsApp
        </a>
      )}
    </div>
  );
}

export function ContactCard({ contact: c, photo, onOpen }: { contact: ServiceContactWithRelations; photo?: string; onOpen: () => void }) {
  return (
    <Card className="flex flex-col gap-4 p-4">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${c.name}`}
        className="flex min-w-0 flex-1 items-start gap-3.5 rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400"
      >
        <ContactPicture contact={c} photo={photo} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-bold tracking-[-0.01em] text-slate-900 dark:text-slate-100">{c.name}</span>
          <span className="block truncate text-[13px] font-semibold text-brand-600 dark:text-brand-400">{c.category?.name}</span>
          <span className="block truncate text-[13px] text-slate-500 dark:text-slate-400">{[c.phone, c.company].filter(Boolean).join(" · ")}</span>
        </span>
        {!c.is_active && <Badge>Inactive</Badge>}
      </button>
      <ContactButtons contact={c} />
    </Card>
  );
}
