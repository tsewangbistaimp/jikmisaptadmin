import { AlertCircle, Check, CheckCheck, Clock } from "lucide-react";
import type { MessageRow } from "@/components/chats/types";
import { cn } from "@/lib/utils";

// What happened to a message we sent on WhatsApp, with the same ticks guests
// know: one for sent, two for delivered, two blue ones for read.

/** A message still "sending" after this long probably lost its result. */
const SENDING_TOO_LONG_MS = 2 * 60 * 1000;

const ICONS = {
  sending: [Clock, "Sending"],
  sent: [Check, "Sent"],
  delivered: [CheckCheck, "Delivered"],
  read: [CheckCheck, "Read"],
  failed: [AlertCircle, "Not delivered"],
} as const;

export function DeliveryIcon({ status, onDark }: { status: NonNullable<MessageRow["delivery_status"]>; onDark?: boolean }) {
  const [Icon, label] = ICONS[status];
  return (
    <span
      title={label}
      className={cn(
        "shrink-0",
        status === "read" && (onDark ? "text-sky-400" : "text-sky-600 dark:text-sky-400"),
        status === "failed" && (onDark ? "text-red-400" : "text-red-600 dark:text-red-400"),
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Under the bubble, only when staff should know about a problem. */
export function DeliveryProblem({ message: m }: { message: MessageRow }) {
  const unsure = m.delivery_status === "sending" && Date.now() - new Date(m.created_at).getTime() > SENDING_TOO_LONG_MS;
  if (m.delivery_status !== "failed" && !unsure) return null;
  return (
    <span
      className={cn(
        "mt-1 flex max-w-[85%] items-start gap-1 text-xs md:max-w-[70%]",
        unsure ? "text-amber-700 dark:text-amber-400" : "text-red-600 dark:text-red-400",
      )}
    >
      <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
      {unsure ? "Not sure if it was sent" : `Not delivered${m.delivery_error ? `: ${m.delivery_error}` : ""}`}
    </span>
  );
}
