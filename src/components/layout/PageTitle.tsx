import * as React from "react";
import { useLocation } from "react-router-dom";
import { navGroups } from "@/components/layout/nav-items";
import { cn } from "@/lib/utils";

const PAGES = navGroups.flatMap((g) => g.items);

/** The menu page that is open. A page inside another one, such as a single investment tool, belongs to the longest match. */
function pageIcon(pathname: string) {
  return PAGES.filter((p) => pathname === p.to || pathname.startsWith(`${p.to}/`)).sort((a, b) => b.to.length - a.to.length)[0]?.icon;
}

/** The heading at the top of every page, with the same icon as in the menu. */
export function PageTitle({ title, subtitle, className }: { title: string; subtitle?: React.ReactNode; className?: string }) {
  const { pathname } = useLocation();
  const Icon = pageIcon(pathname);
  return (
    <div className={cn("flex min-w-0 items-center gap-4", className)}>
      {Icon && (
        <span className="icon-tile hidden h-13 w-13 shrink-0 items-center justify-center rounded-2xl sm:flex" aria-hidden>
          <Icon className="h-6 w-6" />
        </span>
      )}
      <div className="min-w-0">
        <h1 className="text-[28px] font-bold leading-tight tracking-[-0.035em] text-slate-900 md:text-[32px] dark:text-slate-100">{title}</h1>
        {subtitle && <p className="mt-0.5 max-w-2xl text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
    </div>
  );
}
