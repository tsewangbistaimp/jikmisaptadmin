import * as React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { DURATION, EASE_OUT } from "@/lib/motion";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  error?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, error, ...props }, ref) => {
    return (
      <input
        ref={ref}
        className={cn(
          "flex h-14 w-full rounded-2xl border border-slate-200 bg-white px-4 text-base md:text-[15px] text-slate-900 placeholder:text-slate-400 transition-[color,border-color,box-shadow] focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-500/15 dark:focus:border-brand-400 dark:focus:ring-brand-400/20 disabled:cursor-not-allowed disabled:opacity-50 md:h-12 dark:border-white/10 dark:bg-slate-950/50 dark:text-slate-100 dark:placeholder:text-slate-500",
          error && "border-red-500 focus:border-red-500 focus:ring-red-500/15 dark:border-red-400 dark:focus:border-red-400 dark:focus:ring-red-400/20 field-shake",
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: string }
>(({ className, error, ...props }, ref) => {
  return (
    <textarea
      ref={ref}
      className={cn(
        "flex min-h-[96px] w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-base md:text-[15px] text-slate-900 placeholder:text-slate-400 transition-[color,border-color,box-shadow] focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-500/15 dark:focus:border-brand-400 dark:focus:ring-brand-400/20 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-slate-950/50 dark:text-slate-100 dark:placeholder:text-slate-500",
        error && "border-red-500 focus:border-red-500 focus:ring-red-500/15 dark:border-red-400 dark:focus:border-red-400 dark:focus:ring-red-400/20 field-shake",
        className
      )}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn("mb-1.5 block text-[13px] font-semibold text-slate-700 dark:text-slate-300", className)}
      {...props}
    />
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <motion.p
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION.fast, ease: EASE_OUT }}
      className="mt-1.5 text-[13px] text-red-500 dark:text-red-400"
    >
      {message}
    </motion.p>
  );
}

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { error?: string }
>(({ className, error, children, ...props }, ref) => {
  return (
    <select
      ref={ref}
      className={cn(
        "select-arrow flex h-14 w-full appearance-none rounded-2xl border border-slate-200 bg-white pl-4 pr-10 text-base md:text-[15px] text-slate-900 transition-[color,border-color,box-shadow] focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-500/15 dark:focus:border-brand-400 dark:focus:ring-brand-400/20 disabled:cursor-not-allowed disabled:opacity-50 md:h-12 dark:border-white/10 dark:bg-slate-950/50 dark:text-slate-100",
        error && "border-red-500 focus:border-red-500 focus:ring-red-500/15 dark:border-red-400 dark:focus:border-red-400 dark:focus:ring-red-400/20 field-shake",
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
});
Select.displayName = "Select";
