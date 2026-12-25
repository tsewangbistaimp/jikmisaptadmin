import * as React from "react";
import { motion } from "framer-motion";
import { AlertCircle, Loader2, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { fadeUp } from "@/lib/motion";
import { Button } from "@/components/ui/button";

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-5 w-5 animate-spin text-brand-600 dark:text-brand-400", className)} />;
}

export function PageLoader({ rows = 5 }: { rows?: number }) {
  return (
    <div className="w-full space-y-3 p-4" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="hidden h-6 w-16 shrink-0 sm:block" />
        </div>
      ))}
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <motion.div variants={fadeUp} initial="initial" animate="animate" className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
      <div className="mb-2 flex h-[72px] w-[72px] items-center justify-center rounded-full bg-brand-600/12 text-brand-600 dark:bg-brand-400/12 dark:text-brand-400 [&>svg]:size-8 [&>svg]:stroke-[1.75]">
        {icon ?? <Inbox className="h-6 w-6" />}
      </div>
      <p className="text-lg font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">{title}</p>
      {description && <p className="text-sm text-slate-500 max-w-sm dark:text-slate-400">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </motion.div>
  );
}

/** Shown when data could not be loaded, so an empty or partial page is never mistaken for the truth. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={<AlertCircle className="h-6 w-6" />}
      title={message}
      description="Please check your connection."
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton-shimmer rounded-lg", className)} />;
}
