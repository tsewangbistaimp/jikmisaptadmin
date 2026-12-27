import * as React from "react";
import { GripVertical, X } from "lucide-react";
import { moveItem, type DropSpot, type Zones } from "@/lib/custom-layout";
import { cn } from "@/lib/utils";

interface Dragged {
  zone: string;
  id: string;
}

export interface DragSort {
  dragged: Dragged | null;
  spot: DropSpot | null;
  start: (item: Dragged) => void;
  end: () => void;
  /** Goes on the element around all the zones. Each zone in it needs `data-sort-zone`. */
  areaProps: Pick<React.HTMLAttributes<HTMLElement>, "onDragOver" | "onDrop">;
}

/** Drag items to a new place with the mouse. A line shows where the item will land, and nothing moves until it is dropped. */
export function useDragSort(zones: Zones, setZones: (zones: Zones) => void): DragSort {
  const [dragged, setDragged] = React.useState<Dragged | null>(null);
  const [spot, setSpot] = React.useState<DropSpot | null>(null);

  const end = () => {
    setDragged(null);
    setSpot(null);
  };

  return {
    dragged,
    spot,
    start: setDragged,
    end,
    areaProps: {
      onDragOver: (e) => {
        if (!dragged) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const over = e.target as HTMLElement;
        const zoneElement = over.closest<HTMLElement>("[data-sort-zone]");
        const zone = zoneElement?.dataset.sortZone;
        if (!zoneElement || !zone) return;
        const item = over.closest<HTMLElement>("[data-sort-id]");
        if (item) {
          const box = item.getBoundingClientRect();
          const after = isFullWidth(item) ? e.clientY > box.top + box.height / 2 : e.clientX > box.left + box.width / 2;
          const id = item.dataset.sortId!;
          if (spot?.zone !== zone || spot.id !== id || spot.after !== after) setSpot({ zone, id, after });
        } else if (!zoneElement.querySelector("[data-sort-id]")) {
          setSpot({ zone, id: null, after: false });
        }
        // In a gap between items the last place stays chosen.
      },
      onDrop: (e) => {
        if (!dragged) return;
        e.preventDefault();
        if (spot) setZones(moveItem(zones, dragged.zone, dragged.id, spot));
        end();
      },
    },
  };
}

const isFullWidth = (item: HTMLElement) => item.offsetWidth > item.parentElement!.offsetWidth * 0.75;

/** An item while the layout is being changed: it can be dragged, moved with the arrow keys, or removed. Its own links and buttons are off. */
export function SortableItem({
  sort,
  zone,
  id,
  label,
  onMove,
  onRemove,
  compact,
  className,
  style,
  children,
}: {
  sort: DragSort;
  zone: string;
  id: string;
  label: string;
  /** One place back (-1) or forward (1), for the arrow keys. */
  onMove: (step: -1 | 1) => void;
  /** Left out for items that must stay. */
  onRemove?: () => void;
  /** A menu row: the buttons sit inside it. On a card they sit on its top edge. */
  compact?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const element = React.useRef<HTMLDivElement>(null);
  const isDragged = sort.dragged?.zone === zone && sort.dragged.id === id;
  const isTarget = !isDragged && sort.spot?.zone === zone && sort.spot.id === id;
  const sideways = isTarget && element.current !== null && !isFullWidth(element.current);
  const button = cn(
    "flex h-8 w-8 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400",
    compact ? "hover:bg-slate-200 dark:hover:bg-slate-700" : "hover:bg-white/20 dark:hover:bg-black/10",
  );

  return (
    <div
      ref={element}
      data-sort-id={id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", label);
        sort.start({ zone, id });
      }}
      onDragEnd={sort.end}
      style={style}
      className={cn(
        "relative cursor-grab outline-dashed outline-2 outline-slate-300 active:cursor-grabbing dark:outline-slate-600",
        compact ? "rounded-full -outline-offset-2" : "rounded-3xl",
        isDragged && "opacity-40",
        className,
      )}
    >
      <div inert className={compact ? cn(onRemove && "pr-16") : "grid min-w-0 grid-cols-1"}>
        {children}
      </div>

      <div
        className={cn(
          "absolute z-20 flex items-center",
          compact
            ? "right-1.5 top-1/2 -translate-y-1/2 rounded-full bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-300"
            : "-top-3.5 right-4 rounded-full bg-slate-900 text-white dark:bg-slate-100 dark:text-navy-900",
        )}
      >
        {/* Not a <button>: Firefox can't start a drag from one. */}
        <span
          role="button"
          tabIndex={0}
          aria-label={`Move ${label} with the arrow keys`}
          title="Drag to move"
          className={button}
          onKeyDown={(e) => {
            const back = e.key === "ArrowLeft" || e.key === "ArrowUp";
            if (!back && e.key !== "ArrowRight" && e.key !== "ArrowDown") return;
            e.preventDefault();
            onMove(back ? -1 : 1);
            // Moving the item on the page can take the focus away from it.
            const handle = e.currentTarget;
            requestAnimationFrame(() => handle.focus());
          }}
        >
          <GripVertical className="h-4 w-4" />
        </span>
        {onRemove && (
          <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} title="Remove" className={button}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {isTarget && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute z-30 rounded-full bg-brand-500",
            sideways ? "inset-y-0 w-1" : "inset-x-0 h-1",
            sideways && (sort.spot!.after ? "-right-2.5" : "-left-2.5"),
            !sideways && (compact ? (sort.spot!.after ? "-bottom-[3px]" : "-top-[3px]") : sort.spot!.after ? "-bottom-3" : "-top-3"),
          )}
        />
      )}
    </div>
  );
}

/** Moves an item one place within what is shown of its zone. */
export function stepItem(zones: Zones, zone: string, shown: string[], id: string, step: -1 | 1): Zones {
  const next = shown[shown.indexOf(id) + step];
  return next === undefined ? zones : moveItem(zones, zone, id, { zone, id: next, after: step === 1 });
}
