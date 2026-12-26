import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { backdropFade, sheetVariants } from "@/lib/motion";

// The parts of a detail screen (one booking, room or guest), in the same look
// as the mobile app: a full page on a phone, a wide panel on a computer.

export function DetailScreen({
  open,
  onClose,
  title,
  eyebrow,
  actions,
  wide,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Small text above the title. */
  eyebrow?: string;
  /** Round buttons at the top right. */
  actions?: React.ReactNode;
  /** Room for two columns on a computer. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  });

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A pop-up opened from this screen closes first.
      if (e.key === "Escape" && !document.querySelector('[aria-label="Close dialog"]')) onCloseRef.current();
    };
    // Capture: look before the pop-up reacts to the same key press.
    document.addEventListener("keydown", onKey, true);
    document.body.style.overflow = "hidden";
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex justify-center md:items-center md:p-6">
          <motion.div variants={backdropFade} initial="initial" animate="animate" exit="exit" className="absolute inset-0 bg-black/50" onClick={onClose} />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={eyebrow ? `${eyebrow} ${title}` : title}
            tabIndex={-1}
            variants={sheetVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className={cn(
              "relative z-10 flex h-full w-full flex-col overflow-hidden bg-slate-50 outline-none md:h-auto md:max-h-[92vh] md:rounded-4xl dark:bg-slate-950 md:dark:border md:dark:border-slate-800",
              wide ? "md:max-w-2xl lg:max-w-5xl" : "md:max-w-2xl"
            )}
          >
            <header className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4 md:px-6 md:pt-6">
              <RoundButton label="Back" icon={ChevronLeft} onClick={onClose} />
              <div className="min-w-0 flex-1 leading-tight">
                {eyebrow && <p className="truncate text-[13px] text-slate-500 dark:text-slate-400">{eyebrow}</p>}
                <h2 className="truncate text-[22px] font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">{title}</h2>
              </div>
              {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-1 scrollbar-thin md:px-6 md:pb-6">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Two columns on a computer, one under the other on a phone. */
export function DetailColumns({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">{left}</div>
      <div className="min-w-0 space-y-4">{right}</div>
    </div>
  );
}

export function DetailCard({ title, trailing, className, children }: { title?: string; trailing?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn("space-y-4 rounded-3xl border border-transparent bg-white p-5 dark:border-slate-800 dark:bg-slate-900", className)}>
      {title && (
        <div className="flex items-center justify-between gap-3">
          <h3 className="min-w-0 break-words text-[19px] font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">{title}</h3>
          {trailing && <div className="flex shrink-0 flex-wrap justify-end gap-1.5">{trailing}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Name on the left, value on the right. An empty value reads "Not given". */
export function DetailLine({ label, value, strong }: { label: string; value?: React.ReactNode; strong?: boolean }) {
  const empty = value === undefined || value === null || value === "";
  return (
    <div className="flex items-start justify-between gap-4 text-[15px]">
      <span className="shrink-0 text-slate-500 dark:text-slate-400">{label}</span>
      <span
        className={cn(
          "min-w-0 break-words text-right",
          empty ? "text-slate-500 dark:text-slate-400" : "text-slate-900 dark:text-slate-100",
          strong ? "font-bold" : !empty && "font-medium"
        )}
      >
        {empty ? "Not given" : value}
      </span>
    </div>
  );
}

/** A small soft tile with one fact. */
export function DetailTile({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl bg-slate-50 px-4 py-3 dark:bg-slate-800">
      <p className="text-[13px] text-slate-500 dark:text-slate-400">{label}</p>
      <p className="break-words text-[15px] font-bold text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}

export function RoundButton({
  label,
  icon: Icon,
  active,
  danger,
  className,
  ...props
}: { label: string; icon: React.ComponentType<{ className?: string }>; active?: boolean; danger?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400",
        active ? "bg-brand-500 text-white" : "bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700",
        !active && (danger ? "text-red-600 dark:text-red-400" : "text-slate-900 dark:text-slate-100"),
        className
      )}
      {...props}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}
