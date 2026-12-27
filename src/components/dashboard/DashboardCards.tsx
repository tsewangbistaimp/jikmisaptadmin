import * as React from "react";
import { Check, LayoutDashboard, Plus, RotateCcw } from "lucide-react";
import { SortableItem, stepItem, useDragSort } from "@/components/layout/drag-sort";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { useCustomLayout, useZones } from "@/hooks/useCustomLayout";
import { addItem, removeItem, type Zones } from "@/lib/custom-layout";

export type DashboardSection = "today" | "calendar" | "bookings" | "money";

/** Every dashboard card: its name, and how many of the 12 columns it takes on a computer. */
const CARDS = {
  "check-in-today": { title: "Check in today", columns: 3 },
  "check-out-today": { title: "Check out today", columns: 3 },
  "free-rooms": { title: "Free rooms", columns: 3 },
  "guests-now": { title: "Guests staying now", columns: 3 },
  arrivals: { title: "Checking in today", columns: 6 },
  departures: { title: "Checking out today", columns: 6 },
  "to-collect": { title: "Money to collect", columns: 6 },
  "quick-actions": { title: "Quick actions", columns: 6 },
  activity: { title: "Latest activity", columns: 12 },
  calendar: { title: "Calendar", columns: 12 },
  "all-bookings": { title: "All bookings so far", columns: 4 },
  "booking-status": { title: "Bookings by status", columns: 4 },
  "rooms-taken": { title: "Rooms taken today", columns: 4 },
  "bookings-chart": { title: "New bookings and check-ins", columns: 12 },
  "this-month": { title: "This month", columns: 12 },
  "money-chart": { title: "Money in and money out", columns: 12 },
  "money-by-day": { title: "Money in, day by day", columns: 4 },
  "expense-categories": { title: "Where money goes", columns: 4 },
  "expenses-by-month": { title: "Expenses, month by month", columns: 4 },
} as const;

export type DashboardCardId = keyof typeof CARDS;
const CARD_IDS = Object.keys(CARDS) as DashboardCardId[];

/** The standard cards of each tab, row by row, with the row's look on a phone and tablet. */
const ROWS: Record<DashboardSection, { className?: string; cards: DashboardCardId[] }[]> = {
  today: [
    { className: "grid grid-cols-2 gap-4", cards: ["check-in-today", "check-out-today", "free-rooms", "guests-now"] },
    { className: "grid grid-cols-1 gap-4 md:grid-cols-2", cards: ["arrivals", "departures"] },
    { className: "grid grid-cols-1 gap-4 md:grid-cols-2", cards: ["to-collect", "quick-actions"] },
    { cards: ["activity"] },
  ],
  calendar: [{ cards: ["calendar"] }],
  bookings: [
    { className: "grid grid-cols-1 gap-4 md:grid-cols-3", cards: ["all-bookings", "booking-status", "rooms-taken"] },
    { cards: ["bookings-chart"] },
  ],
  money: [
    { cards: ["this-month"] },
    { cards: ["money-chart"] },
    { className: "grid grid-cols-1 gap-4", cards: ["money-by-day", "expense-categories", "expenses-by-month"] },
  ],
};

const STANDARD_CARDS: Zones = Object.fromEntries(Object.entries(ROWS).map(([section, rows]) => [section, rows.flatMap((row) => row.cards)]));

// A little narrower than its columns, so rounding never pushes a card to the
// next line. Cards then grow to fill the line, also when one is removed.
const cardWidth = (id: DashboardCardId): React.CSSProperties => {
  const { columns } = CARDS[id];
  return { flex: `${columns} 1 calc((100% + 1rem) * ${columns / 12} - 1rem - 1px)` };
};

/** Opens the change mode, next to the dashboard tabs. Computers only. */
export function CustomizeButton() {
  const { isComputer, editing, setEditing } = useCustomLayout();
  if (!isComputer) return null;
  return (
    <button
      type="button"
      aria-pressed={editing}
      onClick={() => setEditing(!editing)}
      className="flex h-14 shrink-0 items-center justify-center gap-2.5 rounded-2xl bg-white px-5 text-[13px] font-semibold text-slate-900 transition-colors hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
    >
      {editing ? <Check className="h-6 w-6" aria-hidden /> : <LayoutDashboard className="h-6 w-6" aria-hidden />}
      {editing ? "Done" : "Customize"}
    </button>
  );
}

/** The cards of one dashboard tab. On a computer staff can drag, remove and add them. */
export function DashboardCards({ section, cards }: { section: DashboardSection; cards: Record<DashboardCardId, React.ReactNode> }) {
  const { isComputer, setEditing, resetLayout } = useCustomLayout();
  const { zones, setZones, editing } = useZones("cards", STANDARD_CARDS);
  const sort = useDragSort(zones, setZones);

  // Leaving the dashboard ends the change mode.
  React.useEffect(() => () => setEditing(false), [setEditing]);

  if (!isComputer) {
    return ROWS[section].map((row) => (
      <div key={row.cards[0]} className={row.className}>
        {row.cards.map((id) => (
          <React.Fragment key={id}>{cards[id]}</React.Fragment>
        ))}
      </div>
    ));
  }

  const shown = zones[section] as DashboardCardId[];
  const missing = CARD_IDS.filter((id) => !shown.includes(id));

  return (
    <>
      {editing && (
        <Card className="p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[17px] font-bold tracking-[-0.01em] text-slate-800 dark:text-slate-200">Change your dashboard and menu</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Drag cards and menu pages to move them. Press × to remove one. Changes are saved for you on this computer.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={resetLayout}>
              <RotateCcw className="h-4 w-4" /> Reset all
            </Button>
          </div>
          <p className="mb-2 mt-4 text-[13px] font-semibold text-slate-700 dark:text-slate-300">Add a card to this tab</p>
          <div className="flex flex-wrap gap-2">
            {missing.map((id) => (
              <Button key={id} variant="outline" size="sm" aria-label={`Add ${CARDS[id].title}`} onClick={() => setZones(addItem(zones, section, id))}>
                <Plus className="h-4 w-4" /> {CARDS[id].title}
              </Button>
            ))}
          </div>
        </Card>
      )}

      {shown.length === 0 ? (
        <Card className="p-5">
          <EmptyState title="No cards on this tab" description={editing ? "Add one from the list above." : "Press Customize to add some."} />
        </Card>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-5" data-sort-zone={section} {...(editing && sort.areaProps)}>
          {shown.map((id) =>
            editing ? (
              <SortableItem
                key={id}
                sort={sort}
                zone={section}
                id={id}
                label={CARDS[id].title}
                onMove={(step) => setZones(stepItem(zones, section, shown, id, step))}
                onRemove={() => setZones(removeItem(zones, section, id))}
                className="grid min-w-0 grid-cols-1"
                style={cardWidth(id)}
              >
                {cards[id]}
              </SortableItem>
            ) : (
              <div key={id} className="grid min-w-0 grid-cols-1" style={cardWidth(id)}>
                {cards[id]}
              </div>
            ),
          )}
        </div>
      )}
    </>
  );
}
