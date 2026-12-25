import * as React from "react";
import { cn } from "@/lib/utils";

const TONES = {
  good: "text-emerald-600 dark:text-emerald-400",
  bad: "text-rose-600 dark:text-rose-400",
};

/** A white-card list of facts: one line each, name on the left and number on the right. */
export function FactList({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("divide-y divide-slate-100 dark:divide-slate-800", className)}>{children}</div>;
}

export function FactRow({
  label,
  hint,
  value,
  strong,
  tone,
}: {
  label: string;
  /** Small text under the name. */
  hint?: React.ReactNode;
  value: React.ReactNode;
  /** The most important number of the list. */
  strong?: boolean;
  tone?: "good" | "bad";
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className={cn("text-[15px] text-slate-700 dark:text-slate-300", strong && "font-semibold text-slate-900 dark:text-slate-100")}>{label}</p>
        {hint && <p className="text-[13px] text-slate-500 dark:text-slate-400">{hint}</p>}
      </div>
      <p className={cn("shrink-0 text-right font-semibold", strong && "text-xl font-bold", tone ? TONES[tone] : "text-slate-900 dark:text-slate-100")}>
        {value}
      </p>
    </div>
  );
}
