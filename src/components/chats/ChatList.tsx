import { Globe, MessageCircle, Mic, UserRound } from "lucide-react";
import { listTime } from "@/components/chats/chat-time";
import { DeliveryIcon } from "@/components/chats/DeliveryStatus";
import { chatName, lastMessageText, type ChatRow } from "@/components/chats/types";
import { Badge } from "@/components/ui/badge";
import { cn, initials } from "@/lib/utils";

/** A round picture: the guest's letters, or where they write from. The small
 *  green mark means WhatsApp. */
export function ChatAvatar({ chat, className }: { chat: ChatRow; className?: string }) {
  const guest = chat.booking?.guests?.full_name;
  const whatsapp = chat.channel === "whatsapp";
  const Icon = whatsapp ? UserRound : Globe;
  return (
    <span
      className={cn(
        "relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-bold",
        guest
          ? "bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-400"
          : whatsapp
          ? "bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-400"
          : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
        className,
      )}
    >
      {guest ? initials(guest) : <Icon className="h-5 w-5" aria-hidden />}
      {whatsapp && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-white bg-green-600 text-white dark:border-slate-900">
          <MessageCircle className="h-2.5 w-2.5" aria-hidden />
          <span className="sr-only">WhatsApp</span>
        </span>
      )}
    </span>
  );
}

function StatusBadge({ chat, aiOff }: { chat: ChatRow; aiOff: boolean }) {
  if (chat.needs_human) return <Badge tone="red">Needs you</Badge>;
  if (chat.mode === "human") return <Badge tone="amber">Staff</Badge>;
  if (chat.mode === "closed") return <Badge tone="slate">Closed</Badge>;
  return aiOff ? <Badge tone="slate">AI off</Badge> : <Badge tone="violet">AI</Badge>;
}

export function ChatList({ chats, selectedId, aiOff, onSelect }: {
  chats: ChatRow[];
  selectedId: string | null;
  aiOff: (c: ChatRow) => boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <ul className="space-y-0.5 p-2">
      {chats.map((c) => (
        <li key={c.id}>
          <button
            onClick={() => onSelect(c.id)}
            aria-current={c.id === selectedId || undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60",
              c.id === selectedId && "bg-slate-100 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-800",
            )}
          >
            <ChatAvatar chat={c} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[15px] font-semibold text-slate-900 dark:text-slate-100">{chatName(c)}</span>
                <span className={cn("shrink-0 text-xs", c.needs_human ? "font-bold text-red-600 dark:text-red-400" : "text-slate-500 dark:text-slate-400")}>
                  {listTime(c.last_message_at)}
                </span>
              </span>
              <span className="mt-0.5 flex items-center justify-between gap-2">
                <span
                  className={cn(
                    "flex min-w-0 items-center gap-1 text-sm",
                    c.needs_human ? "font-semibold text-slate-900 dark:text-slate-100" : "text-slate-500 dark:text-slate-400",
                  )}
                >
                  {c.last?.delivery_status === "failed" && <DeliveryIcon status="failed" />}
                  {c.last?.audio_status && <Mic className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                  <span className="truncate">{lastMessageText(c.last)}</span>
                </span>
                <StatusBadge chat={c} aiOff={aiOff(c)} />
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
