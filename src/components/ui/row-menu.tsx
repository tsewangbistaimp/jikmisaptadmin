import * as React from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface MenuItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  destructive?: boolean;
}

/** A "More" button whose menu is drawn on top of everything (portal), so it
 *  is never clipped by the table or card it sits in. */
export function RowMenu({ items }: { items: MenuItem[] }) {
  const [pos, setPos] = React.useState<{ top: number; right: number; up: boolean } | null>(null);
  const btnRef = React.useRef<HTMLButtonElement>(null);

  const close = React.useCallback(() => setPos(null), []);

  React.useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos, close]);

  const toggle = () => {
    if (pos) return close();
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const menuHeight = items.length * 44 + 12;
    const up = r.bottom + menuHeight > window.innerHeight - 8;
    setPos({ top: up ? r.top - 4 : r.bottom + 4, right: Math.max(8, window.innerWidth - r.right), up });
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        title="More actions"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={!!pos}
        className="flex h-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <MoreHorizontal className="h-4 w-4" />
        <span className="xl:max-2xl:hidden">More</span>
      </button>
      {pos &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[90]" onClick={close} />
            <div
              role="menu"
              className="fixed z-[91] w-52 rounded-2xl border border-slate-100 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
              style={{ top: pos.up ? undefined : pos.top, bottom: pos.up ? window.innerHeight - pos.top : undefined, right: pos.right }}
            >
              {items.map(({ label, icon: Icon, onClick, destructive }) => (
                <button
                  key={label}
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    close();
                    onClick();
                  }}
                  className={cn(
                    "flex h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium transition-colors",
                    destructive
                      ? "text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                      : "text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800",
                  )}
                >
                  <Icon className="h-4 w-4" /> {label}
                </button>
              ))}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

/** The usual actions of a row: a clear Edit button, with the rest (such as Delete) under "More". */
export function RowActions({ onEdit, onDelete, items = [] }: { onEdit: () => void; onDelete?: () => void; items?: MenuItem[] }) {
  const menu = [...items, ...(onDelete ? [{ label: "Delete", icon: Trash2, onClick: onDelete, destructive: true }] : [])];
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      <Button type="button" size="sm" variant="outline" onClick={onEdit}>
        <Pencil className="h-4 w-4" /> Edit
      </Button>
      {menu.length > 0 && <RowMenu items={menu} />}
    </div>
  );
}
