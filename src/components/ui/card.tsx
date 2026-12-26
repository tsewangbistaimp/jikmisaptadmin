import * as React from "react";
import { motion, type HTMLMotionProps } from "framer-motion";
import { cn } from "@/lib/utils";
import { DURATION, EASE_OUT, fadeUp } from "@/lib/motion";

/**
 * Every Card in the app fades/slides in on mount and lifts slightly on
 * hover — since Card is reused everywhere (Dashboard, Rooms, Expenses,
 * dialogs, table wrappers), this one component upgrade cascades the
 * "premium SaaS" polish across the whole app without touching each page.
 * Entrance only plays once per mount (stable `key`s mean it won't replay
 * on every re-render), and the hover lift is a pure `transform` (GPU).
 */
export function Card({ className, glass, ...props }: HTMLMotionProps<"div"> & { glass?: boolean }) {
  return (
    <motion.div
      variants={fadeUp}
      initial="initial"
      animate="animate"
      whileHover={{ y: -2 }}
      transition={{ duration: DURATION.fast, ease: EASE_OUT }}
      className={cn(
        "app-card rounded-3xl border",
        glass ? "glass-surface border-transparent dark:border-slate-800" : "border-transparent bg-white dark:border-slate-800 dark:bg-slate-900",
        className
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-5 pb-0", className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-[19px] font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100", className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-slate-500 dark:text-slate-400", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center gap-2 p-5 pt-0", className)} {...props} />;
}

/** The round tinted icon at the start of a row, like in the mobile app. */
export function RowIcon({ icon: Icon, className }: { icon: React.ComponentType<{ className?: string }>; className?: string }) {
  return (
    <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:text-brand-400", className)}>
      <Icon className="h-[22px] w-[22px]" />
    </span>
  );
}
