import * as React from "react";
import { motion, type HTMLMotionProps } from "framer-motion";
import { cn } from "@/lib/utils";
import { DURATION, EASE_OUT, fadeUp } from "@/lib/motion";

/**
 * Every Card in the app fades/slides in on mount. Its finish (line, light
 * and shadow) is the .surface class in index.css. Only a card that opens
 * something lifts on hover. Entrance only plays once per mount (stable
 * `key`s mean it won't replay on every re-render), and the hover lift is a
 * pure `transform` (GPU).
 */
export function Card({ className, ...props }: HTMLMotionProps<"div">) {
  return (
    <motion.div
      variants={fadeUp}
      initial="initial"
      animate="animate"
      whileHover={props.onClick ? { y: -3 } : undefined}
      transition={{ duration: DURATION.fast, ease: EASE_OUT }}
      className={cn(
        "app-card surface rounded-3xl border bg-white dark:bg-slate-900",
        props.onClick && "surface-link",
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
