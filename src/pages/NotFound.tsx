import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fadeUp } from "@/lib/motion";

export default function NotFound() {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-slate-50 px-4 text-center dark:bg-slate-950">

      <motion.div variants={fadeUp} initial="initial" animate="animate" className="relative flex flex-col items-center gap-3">
        <div className="mb-2 flex h-[72px] w-[72px] items-center justify-center rounded-full bg-brand-600/12 text-brand-600 dark:bg-brand-400/12 dark:text-brand-400">
          <Compass className="h-8 w-8" strokeWidth={1.75} />
        </div>
        <p className="text-6xl font-bold tracking-[-0.035em] text-slate-900 dark:text-slate-100">
          404
        </p>
        <p className="text-lg font-medium text-slate-700 dark:text-slate-300">Page not found</p>
        <p className="max-w-xs text-sm text-slate-500 dark:text-slate-400">
          The page you're looking for doesn't exist or may have been moved.
        </p>
        <Link to="/" className="mt-3">
          <Button>Back to Dashboard</Button>
        </Link>
      </motion.div>
    </div>
  );
}
