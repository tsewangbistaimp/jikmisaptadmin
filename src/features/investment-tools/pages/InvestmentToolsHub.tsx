// ============================================================================
// Real Estate Investment Tools — dashboard hub.
// Brand-new, isolated page. Lists all 10 tools as cards; nothing here reads
// from or writes to Supabase, and nothing here is imported by any existing
// page.
// ============================================================================
import type { ComponentType } from "react";
import { Link } from "react-router-dom";
import {
  Calculator,
  PiggyBank,
  Percent,
  TrendingUp,
  Layers,
  LineChart as LineChartIcon,
  Home as HomeIcon,
  Wallet,
  Banknote,
  FileDown,
  ChevronRight,
} from "lucide-react";

interface ToolDef {
  to: string;
  title: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}

const TOOLS: ToolDef[] = [
  { to: "/investment-tools/mortgage", title: "Monthly loan payment", description: "How much you pay the bank each month", icon: Calculator },
  { to: "/investment-tools/affordability", title: "What can I afford?", description: "The highest price that fits your income", icon: Wallet },
  { to: "/investment-tools/buy-vs-rent", title: "Buy or rent?", description: "Which one leaves you with more money", icon: HomeIcon },
  { to: "/investment-tools/compare", title: "Compare properties", description: "2 to 5 properties next to each other", icon: Layers },
  { to: "/investment-tools/cash-flow", title: "Money left each month", description: "Rent minus every cost", icon: Banknote },
  { to: "/investment-tools/rental-roi", title: "Rental profit", description: "What a rental earns in a year (ROI)", icon: PiggyBank },
  { to: "/investment-tools/rental-yield", title: "Rent compared with price", description: "Rental yield", icon: Percent },
  { to: "/investment-tools/appreciation", title: "Future price", description: "What a property could be worth later", icon: TrendingUp },
  { to: "/investment-tools/projection", title: "Next 5, 10 and 20 years", description: "Value, loan and rent over time", icon: LineChartIcon },
  { to: "/investment-tools/report", title: "PDF report", description: "A report about one property to share", icon: FileDown },
];

export default function InvestmentToolsHub() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Investment Tools</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">What do you want to know? These do not change your bookings.</p>
      </div>

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {TOOLS.map(({ to, title, description, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="flex min-h-[72px] items-center gap-3.5 rounded-2xl bg-white px-4 py-3 transition-colors hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
              <Icon className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-slate-900 dark:text-slate-100">{title}</span>
              <span className="block text-[13px] text-slate-500 dark:text-slate-400">{description}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
          </Link>
        ))}
      </div>
    </div>
  );
}
