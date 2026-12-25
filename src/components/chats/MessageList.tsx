import * as React from "react";
import { ArrowDown, Bot } from "lucide-react";
import { chatClock, dayLabel } from "@/components/chats/chat-time";
import { DeliveryIcon, DeliveryProblem } from "@/components/chats/DeliveryStatus";
import type { MessageRow } from "@/components/chats/types";
import { VoiceMessage } from "@/components/chats/VoiceMessage";
import { cn } from "@/lib/utils";

/** Closer to the end than this counts as reading the newest message. */
const NEAR_END_PX = 120;

/** Kept for the AI only, not something staff need to read. */
const HIDDEN = "booking_check_failed";

const PILL = "rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400";

/** The messages of one chat, by day, with the newest at the bottom. */
export function MessageList({ messages }: { messages: MessageRow[] }) {
  const box = React.useRef<HTMLDivElement>(null);
  const atEnd = React.useRef(true);
  const [showJump, setShowJump] = React.useState(false);
  const shown = messages.filter((m) => !(m.sender === "system" && m.content === HIDDEN));
  const last = shown.at(-1);

  const jump = () => box.current?.scrollTo({ top: box.current.scrollHeight });

  // A new message moves the chat down, but not while staff read older ones.
  // Their own reply always does.
  React.useLayoutEffect(() => {
    if (!last) return;
    if (atEnd.current || last.sender === "staff") jump();
    else setShowJump(true);
  }, [last?.id, last?.sender, last]);

  // Stay at the end when the box gets smaller, for example with the keyboard.
  React.useEffect(() => {
    if (!box.current) return;
    const size = new ResizeObserver(() => atEnd.current && jump());
    size.observe(box.current);
    return () => size.disconnect();
  }, []);

  return (
    <div className="relative min-h-0 flex-1 bg-slate-50 dark:bg-slate-950/50">
      <div
        ref={box}
        role="log"
        aria-label="Messages"
        className="flex h-full flex-col overflow-y-auto overscroll-contain px-3 py-4 md:px-6"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX;
          if (atEnd.current) setShowJump(false);
        }}
      >
        {/* A short chat sits at the bottom, next to the reply box. */}
        <div className="mt-auto" />
        {shown.length === 0 && <p className="text-center text-sm text-slate-500 dark:text-slate-400">No messages yet.</p>}
        {shown.map((m, i) => {
          const before = shown[i - 1];
          const day = dayLabel(m.created_at);
          const newDay = !before || dayLabel(before.created_at) !== day;
          const newSender = newDay || before.sender !== m.sender || before.author?.full_name !== m.author?.full_name;
          return (
            <React.Fragment key={m.id}>
              {newDay && <p className={cn("mx-auto mb-2", PILL, i > 0 && "mt-5")}>{day}</p>}
              {m.sender === "system" ? (
                <p className={cn("mx-auto my-2 text-center font-medium", PILL)}>{m.content} · {chatClock(m.created_at)}</p>
              ) : (
                <Bubble message={m} first={newSender} />
              )}
            </React.Fragment>
          );
        })}
      </div>
      {showJump && (
        <button
          onClick={jump}
          className="absolute bottom-4 left-1/2 flex h-10 -translate-x-1/2 items-center gap-1.5 rounded-full bg-slate-900 px-4 text-sm font-semibold text-white shadow-lg dark:bg-slate-100 dark:text-navy-900"
        >
          <ArrowDown className="h-4 w-4" aria-hidden /> New message
        </button>
      )}
    </div>
  );
}

function Bubble({ message: m, first }: { message: MessageRow; first: boolean }) {
  const staff = m.sender === "staff";
  const meta = (
    <span className={cn("flex items-center gap-1 text-[11px]", staff ? "text-slate-300" : "text-slate-500 dark:text-slate-400")}>
      {chatClock(m.created_at)}
      {m.delivery_status && <DeliveryIcon status={m.delivery_status} onDark={staff} />}
    </span>
  );
  return (
    <div className={cn("flex flex-col", m.sender === "guest" ? "items-start" : "items-end", first ? "mt-3" : "mt-1")}>
      {first && m.sender !== "guest" && (
        <span className="mb-1 flex items-center gap-1 px-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
          {m.sender === "assistant" ? <><Bot className="h-3.5 w-3.5" aria-hidden /> AI</> : (m.author?.full_name ?? "Reception")}
        </span>
      )}
      {first && m.sender === "guest" && <span className="sr-only">Guest</span>}
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug md:max-w-[70%]",
          m.sender === "guest" && "bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100",
          m.sender === "assistant" && "bg-violet-100 text-slate-900 dark:bg-violet-500/20 dark:text-slate-100",
          staff && "bg-[#1c1e2b] text-white dark:bg-slate-700",
          first && (m.sender === "guest" ? "rounded-tl-md" : "rounded-tr-md"),
        )}
      >
        {m.audio_status ? (
          <>
            <VoiceMessage status={m.audio_status} path={m.audio_path} seconds={m.audio_seconds} createdAt={m.created_at} onDark={staff} />
            <span className="flex justify-end">{meta}</span>
          </>
        ) : (
          <>
            <span className="whitespace-pre-wrap break-words">{m.content}</span>
            {/* Beside the last line if it fits, else below it. */}
            <span className="float-right ml-3 mt-1.5">{meta}</span>
          </>
        )}
      </div>
      <DeliveryProblem message={m} />
    </div>
  );
}
