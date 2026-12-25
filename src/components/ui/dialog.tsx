import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { backdropFade, scaleFade } from "@/lib/motion";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}

export function Dialog({ open, onClose, title, description, children, className }: DialogProps) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        // This outer motion.div carries no animation of its own — it only
        // needs to BE a motion component so AnimatePresence can hold the
        // whole tree mounted until its animated descendants (backdrop +
        // card) finish playing their exit animations, instead of the
        // dialog just vanishing instantly on close.
        <motion.div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <motion.div
            variants={backdropFade}
            initial="initial"
            animate="animate"
            exit="exit"
            className="absolute inset-0 bg-black/50 md:backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            variants={scaleFade}
            initial="initial"
            animate="animate"
            exit="exit"
            className={cn(
              "relative z-10 max-h-[92dvh] w-full max-w-lg overflow-y-auto overflow-x-hidden rounded-t-4xl bg-white p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] sm:max-h-[90vh] sm:rounded-4xl sm:p-6 dark:border dark:border-slate-800 dark:bg-slate-900",
              className
            )}
          >
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                {title && <h2 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">{title}</h2>}
                {description && <p className="text-sm text-slate-500 mt-1 dark:text-slate-400">{description}</p>}
              </div>
              <button
                onClick={onClose}
                aria-label="Close dialog"
                className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-900 transition-colors hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  destructive,
  loading,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  loading?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description} className="max-w-sm">
      <div className="mt-2 flex justify-end gap-2">
        <button
          onClick={onClose}
          className="h-12 rounded-full border border-slate-200 px-5 text-[15px] font-semibold text-slate-900 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          onClick={onConfirm}
          disabled={loading}
          className={cn(
            "h-12 rounded-full px-5 text-[15px] font-semibold text-white transition-colors disabled:opacity-50",
            destructive ? "bg-red-500 hover:bg-red-600" : "bg-brand-500 hover:bg-brand-600"
          )}
        >
          {loading ? "Please wait…" : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
