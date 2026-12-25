import * as React from "react";
import { toast } from "sonner";
import { AlertCircle, ArrowLeft, Bot, Check, CheckCheck, Clock, Hand, Send, UserRound } from "lucide-react";
import { VoiceMessage } from "@/components/chats/VoiceMessage";
import { VoiceRecorder, type VoiceRecording } from "@/components/chats/VoiceRecorder";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FilterChips } from "@/components/ui/choice";
import { Textarea } from "@/components/ui/input";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { useLiveChats } from "@/hooks/useAiChats";
import { supabase } from "@/lib/supabase";
import { cn, formatDateTime } from "@/lib/utils";

// AI Chats (AI assistant, Step 13). Staff read guest chats with Jikmis
// Assistant, take one over (the AI goes quiet), reply as reception, and hand
// it back. All changes go through database functions that check the person
// is active staff: staff_take_over_chat, staff_send_chat_message,
// staff_hand_back_chat. Guests see reception's replies within a few seconds.
// WhatsApp chats (Step 16): replies go through the whatsapp-staff-reply
// function, which saves them the same way and sends them on WhatsApp.
// New messages and changes show up by themselves (useLiveChats).
// Messages we send on WhatsApp show Sending, Sent, Delivered, Read or
// "Not delivered" (DeliveryTick). While the WhatsApp AI is switched off,
// guest messages are still saved here and wait for staff. Voice messages can
// be played (VoiceMessage), and staff can record one for WhatsApp guests
// (VoiceRecorder).

interface ChatRow {
  id: string;
  channel: "website" | "whatsapp";
  whatsapp_phone: string | null;
  mode: "ai" | "human" | "closed";
  needs_human: boolean;
  needs_human_at: string | null;
  last_message_at: string;
  created_at: string;
  handler: { full_name: string } | null;
  booking: { booking_number: string; guests: { full_name: string } | null } | null;
}

interface MessageRow {
  id: string;
  sender: "guest" | "assistant" | "staff" | "system";
  content: string;
  created_at: string;
  author: { full_name: string } | null;
  /** Only for messages sent on WhatsApp since the ticks were added. */
  delivery_status: "sending" | "sent" | "delivered" | "read" | "failed" | null;
  delivery_error: string | null;
  /** Only for WhatsApp voice messages since recordings are kept. */
  audio_status: "saving" | "ready" | "failed" | null;
  audio_path: string | null;
  audio_seconds: number | null;
}

/** How often to check for changes while there is no live connection. */
const OFFLINE_REFRESH_MS = 5000;
/** A message still "sending" after this long probably lost its result. */
const SENDING_TOO_LONG_MS = 2 * 60 * 1000;

/** What happened to a message we sent on WhatsApp. */
function DeliveryTick({ message: m }: { message: MessageRow }) {
  if (!m.delivery_status) return null;
  const line = "mt-0.5 flex items-center gap-1 text-[11px]";
  if (m.delivery_status === "failed") {
    return (
      <span className={cn(line, "max-w-[85%] text-red-600 dark:text-red-400")}>
        <AlertCircle className="h-3 w-3 shrink-0" /> Not delivered{m.delivery_error ? `: ${m.delivery_error}` : ""}
      </span>
    );
  }
  if (m.delivery_status === "sending" && Date.now() - new Date(m.created_at).getTime() > SENDING_TOO_LONG_MS) {
    return (
      <span className={cn(line, "text-amber-700 dark:text-amber-400")}>
        <AlertCircle className="h-3 w-3 shrink-0" /> Not sure if it was sent
      </span>
    );
  }
  const [Icon, label] = {
    sending: [Clock, "Sending"] as const,
    sent: [Check, "Sent"] as const,
    delivered: [CheckCheck, "Delivered"] as const,
    read: [CheckCheck, "Read"] as const,
  }[m.delivery_status];
  return (
    <span className={cn(line, m.delivery_status === "read" ? "text-sky-600 dark:text-sky-400" : "text-slate-400 dark:text-slate-500")}>
      <Icon className="h-3 w-3" /> {label}
    </span>
  );
}

/** The name shown for a chat: the verified guest, else where they wrote from. */
function chatName(c: ChatRow): string {
  if (c.booking?.guests?.full_name) return c.booking.guests.full_name;
  if (c.booking) return c.booking.booking_number;
  return c.channel === "whatsapp" && c.whatsapp_phone ? `+${c.whatsapp_phone}` : "Website visitor";
}

/** The error text an Edge Function sent back, if any. */
async function functionError(error: unknown): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ctx = (error as any)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = await ctx.json();
      if (body && typeof body.error === "string") return body.error;
    } catch {
      // not JSON
    }
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export default function AiChats() {
  const [chats, setChats] = React.useState<ChatRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState<"all" | "needs" | "human">("all");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [whatsappAiOn, setWhatsappAiOn] = React.useState(true);

  // Only the newest load may update the list, so a slow older one can't undo it.
  const loadNo = React.useRef(0);

  const loadChats = React.useCallback(async () => {
    const no = ++loadNo.current;
    let q = supabase
      .from("ai_conversations")
      .select(
        "id, channel, whatsapp_phone, mode, needs_human, needs_human_at, last_message_at, created_at, " +
          "handler:profiles!ai_conversations_handled_by_fkey(full_name), " +
          "booking:bookings!ai_conversations_verified_booking_id_fkey(booking_number, guests(full_name))",
      )
      .order("needs_human", { ascending: false })
      .order("last_message_at", { ascending: false })
      .limit(100);
    if (filter === "needs") q = q.eq("needs_human", true);
    if (filter === "human") q = q.eq("mode", "human");
    const [{ data, error }, settings] = await Promise.all([
      q,
      supabase.from("ai_settings").select("whatsapp_enabled").maybeSingle(),
    ]);
    if (no !== loadNo.current) return;
    if (settings.data) setWhatsappAiOn(settings.data.whatsapp_enabled === true);
    if (error) {
      toast.error(error.message);
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setChats(((data ?? []) as any[]).map((c) => {
        const booking = one(c.booking) as { booking_number: string; guests: unknown } | null;
        return {
          ...c,
          handler: one(c.handler),
          booking: booking ? { ...booking, guests: one(booking.guests as never) } : null,
        };
      }) as ChatRow[]);
    }
    setLoading(false);
  }, [filter]);

  React.useEffect(() => {
    loadChats();
  }, [loadChats]);
  useLiveChats(loadChats, OFFLINE_REFRESH_MS * 2);

  const selected = chats.find((c) => c.id === selectedId) ?? null;
  const aiOff = (c: ChatRow) => c.channel === "whatsapp" && !whatsappAiOn;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">AI Chats</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Guests talk with the AI here. Press Take over to answer yourself.
        </p>
      </div>

      <FilterChips
        label="Show chats"
        options={[
          { value: "all", label: "All" },
          { value: "needs", label: "Needs you" },
          { value: "human", label: "Staff answering" },
        ]}
        value={filter}
        onChange={setFilter}
      />

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <Card className={cn("overflow-hidden", selected && "hidden lg:block")}>
          {loading ? (
            <PageLoader />
          ) : chats.length === 0 ? (
            <EmptyState title="No chats here" description="Guest chats from the website show up here." />
          ) : (
            <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {chats.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => setSelectedId(c.id)}
                    className={cn(
                      "w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60",
                      c.id === selectedId && "bg-slate-50 dark:bg-slate-800/60",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                        {chatName(c)}
                      </span>
                      <span className="shrink-0 text-[11px] text-slate-400 dark:text-slate-500">{formatDateTime(c.last_message_at)}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {c.needs_human && <Badge tone="red">Needs you</Badge>}
                      {c.mode === "human" ? (
                        <Badge tone="amber">{c.handler?.full_name ?? "Staff"} answering</Badge>
                      ) : c.mode === "ai" && aiOff(c) ? (
                        <Badge tone="slate">AI off</Badge>
                      ) : c.mode === "ai" ? (
                        <Badge tone="violet">AI answering</Badge>
                      ) : (
                        <Badge tone="slate">Closed</Badge>
                      )}
                      {c.booking && <Badge tone="slate">{c.booking.booking_number}</Badge>}
                      {c.channel === "whatsapp" && <Badge tone="green">WhatsApp</Badge>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {selected ? (
          <ChatView key={selected.id} chat={selected} aiOff={aiOff(selected)} onBack={() => setSelectedId(null)} onChanged={loadChats} />
        ) : (
          <Card className="hidden items-center justify-center p-10 text-sm text-slate-500 dark:text-slate-400 lg:flex">
            Pick a chat on the left to read it.
          </Card>
        )}
      </div>
    </div>
  );
}

function ChatView({ chat, aiOff, onBack, onChanged }: {
  chat: ChatRow;
  /** The WhatsApp AI is switched off, so only staff can answer this chat. */
  aiOff: boolean;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [messages, setMessages] = React.useState<MessageRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [draft, setDraft] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
  const listRef = React.useRef<HTMLDivElement>(null);
  const loadNo = React.useRef(0);
  // True from the moment a reply is sent, so a second Enter can't send it again.
  const sending = React.useRef(false);
  // The key of the reply being sent. Trying the same text again uses the same
  // key, so the server never sends it to the guest twice.
  const replyKey = React.useRef<{ text: string; id: string } | null>(null);

  const load = React.useCallback(async () => {
    const no = ++loadNo.current;
    const { data, error } = await supabase
      .from("ai_messages")
      .select("id, sender, content, created_at, delivery_status, delivery_error, audio_status, audio_path, audio_seconds, author:profiles!ai_messages_staff_id_fkey(full_name)")
      .eq("conversation_id", chat.id)
      .order("created_at", { ascending: false })
      .limit(200);
    if (no !== loadNo.current) return;
    if (error) toast.error(error.message);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    else setMessages(((data ?? []) as any[]).map((m) => ({ ...m, author: one(m.author) })).reverse() as MessageRow[]);
    setLoading(false);
  }, [chat.id]);

  React.useEffect(() => {
    load();
  }, [load]);
  useLiveChats(load, OFFLINE_REFRESH_MS, chat.id);

  React.useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  const call = async (fn: string, args: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return false;
    }
    if (ok) toast.success(ok);
    await load();
    onChanged();
    return true;
  };

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      await sendDraft();
    } finally {
      sending.current = false;
    }
  };

  const sendDraft = async () => {
    const text = draft.trim();
    if (!text) return;
    if (chat.channel !== "whatsapp") {
      if (await call("staff_send_chat_message", { p_conversation_id: chat.id, p_content: text }, "")) setDraft("");
      return;
    }
    // WhatsApp: saved and sent by the server (only within 24 hours of the guest's last message).
    if (replyKey.current?.text !== text) replyKey.current = { text, id: crypto.randomUUID() };
    if (await sendOnWhatsApp({ conversation_id: chat.id, text, client_id: replyKey.current.id })) {
      replyKey.current = null;
      setDraft("");
    }
  };

  const sendVoice = async (recording: VoiceRecording) => {
    const form = new FormData();
    form.append("conversation_id", chat.id);
    form.append("client_id", recording.id);
    form.append("voice", recording.file, "voice");
    return await sendOnWhatsApp(form);
  };

  /** true when the reply is in the chat (sent or not), so it can be cleared. */
  const sendOnWhatsApp = async (body: FormData | Record<string, string>): Promise<boolean> => {
    let inChat = true;
    setBusy(true);
    const { error } = await supabase.functions.invoke("whatsapp-staff-reply", { body });
    setBusy(false);
    if (error) {
      const message = await functionError(error);
      toast.error(message);
      // "Saved, but not delivered" or "already being sent": the reply is in
      // the chat with its status.
      inChat = message.startsWith("Saved,") || message.startsWith("This reply is already");
    }
    await load();
    onChanged();
    return inChat;
  };

  return (
    <Card className="flex max-h-[80vh] flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={onBack} className="lg:hidden" aria-label="Back to chats">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {chatName(chat)}
              {chat.booking && <span className="ml-1 text-slate-500 dark:text-slate-400">· {chat.booking.booking_number}</span>}
              {chat.channel === "whatsapp" && chat.booking && chat.whatsapp_phone && (
                <span className="ml-1 text-slate-500 dark:text-slate-400">· +{chat.whatsapp_phone}</span>
              )}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {chat.mode === "human"
                ? `Reception is answering${chat.handler ? ` (${chat.handler.full_name})` : ""}. The AI is quiet.`
                : chat.mode === "ai"
                ? aiOff
                  ? "The WhatsApp AI is off. Only staff can answer."
                  : "The AI is answering."
                : "This chat is closed."}
            </p>
          </div>
        </div>
        {chat.mode === "ai" && (
          <Button
            size="sm"
            loading={busy}
            onClick={() => call("staff_take_over_chat", { p_conversation_id: chat.id }, "You have the chat now")}
          >
            <Hand className="h-4 w-4" /> Take over
          </Button>
        )}
        {chat.mode === "human" && (
          <Button
            size="sm"
            variant="outline"
            loading={busy}
            onClick={() => call("staff_hand_back_chat", { p_conversation_id: chat.id }, aiOff ? "Handed back. The WhatsApp AI is off, so it will not answer." : "The AI has the chat again")}
          >
            <Bot className="h-4 w-4" /> Hand back to AI
          </Button>
        )}
      </div>

      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto bg-slate-50/60 px-4 py-4 dark:bg-slate-900/40">
        {loading ? (
          <PageLoader rows={3} />
        ) : messages.length === 0 ? (
          <p className="text-center text-sm text-slate-500 dark:text-slate-400">No messages yet.</p>
        ) : (
          messages.map((m) =>
            m.sender === "system" ? (
              m.content === "booking_check_failed" ? null : (
                <p key={m.id} className="text-center text-[11px] text-slate-400 dark:text-slate-500">
                  {m.content} · {formatDateTime(m.created_at)}
                </p>
              )
            ) : (
              <div key={m.id} className={cn("flex flex-col", m.sender === "guest" ? "items-start" : "items-end")}>
                <span className="mb-0.5 flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                  {m.sender === "guest" ? (
                    <><UserRound className="h-3 w-3" /> Guest</>
                  ) : m.sender === "assistant" ? (
                    <><Bot className="h-3 w-3" /> AI</>
                  ) : (
                    <>Reception{m.author ? `: ${m.author.full_name}` : ""}</>
                  )}
                  {" · "}
                  {formatDateTime(m.created_at)}
                </span>
                <div
                  className={cn(
                    "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-[15px]",
                    m.sender === "guest" && "rounded-bl-md bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100",
                    m.sender === "assistant" && "rounded-br-md bg-violet-50 text-slate-800 dark:bg-violet-500/15 dark:text-slate-100",
                    m.sender === "staff" && "rounded-br-md bg-[#1c1e2b] text-white",
                  )}
                >
                  {m.audio_status ? (
                    <VoiceMessage status={m.audio_status} path={m.audio_path} seconds={m.audio_seconds} createdAt={m.created_at} onDark={m.sender === "staff"} />
                  ) : (
                    m.content
                  )}
                </div>
                {m.sender !== "guest" && <DeliveryTick message={m} />}
              </div>
            ),
          )
        )}
      </div>

      {chat.mode === "human" ? (
        <div className="flex items-end gap-2 border-t border-slate-100 p-3 dark:border-slate-800">
          <Textarea
            className={cn(recording && "hidden")}
            value={draft}
            maxLength={2000}
            rows={2}
            placeholder={chat.channel === "whatsapp" ? "Type your WhatsApp reply to the guest…" : "Type your reply to the guest…"}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          {chat.channel === "whatsapp" && <VoiceRecorder onSend={sendVoice} onActive={setRecording} disabled={busy} />}
          {!recording && (
            <Button onClick={send} loading={busy} disabled={!draft.trim()}>
              <Send className="h-4 w-4" /> Send
            </Button>
          )}
        </div>
      ) : chat.mode === "ai" ? (
        <p className="border-t border-slate-100 p-3 text-center text-xs text-slate-500 dark:text-slate-400 dark:border-slate-800">
          {aiOff ? "The AI is off, so this guest is waiting for you. Press Take over to reply." : "Press Take over to reply yourself."}
        </p>
      ) : null}
    </Card>
  );
}
