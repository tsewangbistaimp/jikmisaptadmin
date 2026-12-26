import * as React from "react";
import { cn } from "@/lib/utils";

type BadgeTone = "slate" | "green" | "amber" | "red" | "blue" | "violet" | "gold" | "navy";

const toneClasses: Record<BadgeTone, string> = {
  slate: "bg-slate-100 text-slate-600 before:bg-slate-400 dark:bg-slate-800 dark:text-slate-300",
  green: "bg-green-50 text-green-700 before:bg-green-500 dark:before:bg-green-400",
  amber: "bg-amber-50 text-amber-700 before:bg-amber-500 dark:before:bg-amber-400",
  red: "bg-red-50 text-red-700 before:bg-red-500 dark:before:bg-red-400",
  blue: "bg-blue-50 text-blue-700 before:bg-blue-500 dark:before:bg-blue-400",
  violet: "bg-violet-50 text-violet-700 before:bg-violet-500 dark:before:bg-violet-400",
  // Premium-tier accents (VIP guests, featured rooms, etc.) — distinct from
  // the semantic tones above, which stay tied to status meaning.
  gold: "bg-brand-50 text-brand-700 before:bg-brand-500",
  navy: "bg-slate-900 text-white before:bg-white dark:bg-slate-100 dark:text-navy-900 dark:before:bg-navy-900",
};

export function Badge({
  className,
  tone = "slate",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-[9px] py-1 text-xs font-bold transition-colors",
        // The status dot. A badge that has its own icon does not need one.
        "before:size-[7px] before:shrink-0 before:rounded-full before:content-[''] has-[svg]:before:hidden",
        toneClasses[tone],
        className
      )}
      {...props}
    />
  );
}
