import * as React from "react";
import { ChevronDown } from "lucide-react";
import { FieldError } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// Small building blocks that keep a page short and easy to read, in the same
// look as the New Booking steps.

const SELECTED = "bg-slate-900 text-white dark:bg-slate-100 dark:text-navy-900";

const TILE_COLUMNS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
  6: "grid-cols-3 lg:grid-cols-6",
};

export interface SectionTile<T extends string> {
  value: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** A number shown on the tile, for example how many bills are late. */
  badge?: number;
}

/** Big buttons that split one long page into a few short parts. */
export function SectionTiles<T extends string>({
  label,
  tiles,
  value,
  onChange,
  inset,
}: {
  /** What the buttons are for, read out by screen readers. */
  label: string;
  tiles: SectionTile<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Inside a white card or pop-up. */
  inset?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className={cn("grid gap-2 sm:gap-2.5", TILE_COLUMNS[tiles.length] ?? "grid-cols-3")}>
      {tiles.map(({ value: tile, label: text, icon: Icon, badge }) => (
        <button
          key={tile}
          type="button"
          aria-pressed={tile === value}
          onClick={() => onChange(tile)}
          className={cn(
            "relative flex h-20 w-full flex-col items-center justify-center gap-1.5 rounded-2xl border px-1 transition-colors md:h-14 md:flex-row md:gap-2.5",
            "text-slate-900 dark:text-slate-100",
            !inset && "surface surface-link bg-white dark:bg-slate-900",
            inset && tile !== value && "border-transparent bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700",
            tile === value && "surface-selected",
          )}
        >
          <Icon className={cn("h-6 w-6 shrink-0", tile === value ? "text-brand-600 dark:text-brand-400" : "text-slate-500 dark:text-slate-400")} aria-hidden />
          <span className="max-w-full truncate text-[13px] font-semibold">{text}</span>
          {!!badge && (
            <span className="absolute right-2 top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-bold text-white md:static">
              {badge > 9 ? "9+" : badge}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** One question with every answer visible, instead of a dropdown. */
export function ChoiceButtons<T extends string>({
  legend,
  options,
  value,
  onChange,
  error,
  className,
}: {
  legend: string;
  options: Record<T, string>;
  value: T | undefined;
  onChange: (value: T) => void;
  error?: string;
  className?: string;
}) {
  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="mb-1.5 text-[13px] font-semibold text-slate-700 dark:text-slate-300">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {(Object.entries(options) as [T, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === value}
            onClick={() => onChange(key)}
            className={cn(
              "h-11 rounded-full border px-4 text-sm font-semibold transition-colors",
              key === value
                ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-navy-900"
                : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <FieldError message={error} />
    </fieldset>
  );
}

/** The same buttons above a list, to choose what the list shows. */
export function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
  inset,
  className,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Inside a white card or pop-up. */
  inset?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex gap-2",
        // Many choices stay on one line that slides sideways on a phone.
        options.length > 4 ? "-mx-4 overflow-x-auto px-4 scrollbar-none md:mx-0 md:flex-wrap md:px-0" : "flex-wrap",
        className,
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-11 shrink-0 whitespace-nowrap rounded-full border border-transparent px-4 text-sm font-semibold transition-colors",
            o.value === value ? SELECTED : "text-slate-700 dark:text-slate-300",
            o.value !== value &&
              (inset
                ? "bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"
                : "border-slate-200/80 bg-white hover:bg-slate-100 dark:border-white/8 dark:bg-slate-900 dark:hover:bg-slate-800"),
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A row that opens to show the parts most people don't need every time. */
export function MoreSection({
  title,
  hint = "Optional",
  icon: Icon,
  defaultOpen = false,
  lazy,
  children,
  className,
}: {
  title: string;
  /** Small text under the title, for example what is already filled in. */
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
  defaultOpen?: boolean;
  /** Draw the inside only while it is open. For charts, which need a visible box. */
  lazy?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className={cn("rounded-2xl border border-slate-200 dark:border-white/10", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
      >
        {Icon && <Icon className="h-5 w-5 shrink-0 text-slate-500 dark:text-slate-400" />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</span>
          {hint && <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
        </span>
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-slate-500 transition-transform dark:text-slate-400", open && "rotate-180")} />
      </button>
      {/* Hidden, not removed, so what was typed inside is kept. */}
      <div hidden={!open} className="p-4 pt-2">
        {(open || !lazy) && children}
      </div>
    </div>
  );
}
