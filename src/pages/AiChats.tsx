import * as React from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Bot, Hand, MessagesSquare, Search, Send } from "lucide-react";
import { AlertsButton } from "@/components/chats/AlertsButton";
import { CallButton } from "@/components/chats/CallButton";
import { ChatAvatar, ChatList } from "@/components/chats/ChatList";
import { MessageList } from "@/components/chats/MessageList";
import { chatName, matchesSearch, phoneToCall, type ChatRow, type MessageRow } from "@/components/chats/types";
import { VoiceRecorder, type VoiceRecording } from "@/components/chats/VoiceRecorder";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FilterChips } from "@/components/ui/choice";
import { Input, Textarea } from "@/components/ui/input";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { useLiveChats } from "@/hooks/useAiChats";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

// AI Chats (AI assistant, Step 13). Staff read guest chats with Jikmis
// Assistant, take one over (the AI goes quiet), reply as reception, and hand
// it back. All changes go through database functions that check the person
// is active staff: staff_take_over_chat, staff_send_chat_message,
// staff_hand_back_chat. Guests see reception's replies within a few seconds.
// WhatsApp chats (Step 16): replies go through the whatsapp-staff-reply
// function, which saves them the same way and sends them on WhatsApp.
// New messages and changes show up by themselves (useLiveChats).
// Messages we send on WhatsApp show ticks (DeliveryStatus). While the WhatsApp AI is switched off,
// guest messages are still saved here and wait for staff. Voice messages can
// be played (VoiceMessage), and staff can record one for WhatsApp guests
// (VoiceRecorder).
//
// On a computer the list and the open chat sit side by side and fill the
// screen. Call uses the staff member's own phone (CallButton), not WhatsApp.
// On a phone the open chat covers the whole screen. The open chat is
// in the address (?chat=...), so the phone's back button returns to the list.

/** How often to check for changes while there is no live connection. */
const OFFLINE_REFRESH_MS = 5000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Filter = "all" | "needs" | "human";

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
  const [filter, setFilter] = React.useState<Filter>("all");
  const [search, setSearch] = React.useState("");
  const [params, setParams] = useSearchParams();
  const wide = useMediaQuery("(min-width: 1024px)");
  const area = useFillHeight(wide);
  const [whatsappAiOn, setWhatsappAiOn] = React.useState(true);

  const open = params.get("chat") ?? "";
  const selectedId = UUID.test(open) ? open : null;
  // On a phone, opening a chat is a step that the back button undoes.
  const select = (id: string) => setParams({ chat: id }, { replace: wide || !!selectedId });
  const close = () => setParams({}, { replace: true });

  // Only the newest load may update the list, so a slow older one can't undo it.
  const loadNo = React.useRef(0);

  const loadChats = React.useCallback(async () => {
    const no = ++loadNo.current;
    let q = supabase
      .from("ai_conversations")
      .select(
        "id, channel, whatsapp_phone, mode, needs_human, last_message_at, " +
          "handler:profiles!ai_conversations_handled_by_fkey(full_name), " +
          "booking:bookings!ai_conversations_verified_booking_id_fkey(booking_number, guests(full_name, phone)), " +
          "last:ai_messages(sender, content, audio_status, delivery_status)",
      )
      .order("needs_human", { ascending: false })
      .order("last_message_at", { ascending: false })
      .neq("last.sender", "system")
      .order("created_at", { referencedTable: "last", ascending: false })
      .limit(1, { referencedTable: "last" })
      .limit(100);
    // The open chat always comes along, so it stays open when it no longer fits the filter.
    const only = { all: null, needs: "needs_human.eq.true", human: "mode.eq.human" }[filter];
    if (only) q = q.or(selectedId ? `${only},id.eq.${selectedId}` : only);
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
          last: one(c.last),
          booking: booking ? { ...booking, guests: one(booking.guests as never) } : null,
        };
      }) as ChatRow[]);
    }
    setLoading(false);
  }, [filter, selectedId]);

  React.useEffect(() => {
    loadChats();
  }, [loadChats]);
  useLiveChats(loadChats, OFFLINE_REFRESH_MS * 2);

  const selected = chats.find((c) => c.id === selectedId) ?? null;
  const aiOff = (c: ChatRow) => c.channel === "whatsapp" && !whatsappAiOn;

  const listed = chats.filter(
    (c) => (filter === "all" || (filter === "needs" ? c.needs_human : c.mode === "human")) && matchesSearch(c, search),
  );

  const list = (
    <>
      <div className="space-y-3 border-b border-slate-100 p-4 dark:border-slate-800">
        <h1 className="text-[22px] font-bold leading-tight tracking-[-0.03em] text-slate-900 dark:text-slate-100">AI Chats</h1>
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, phone or message"
            aria-label="Search chats"
            className="h-11 rounded-full pl-11 md:h-11"
          />
        </div>
        <FilterChips
          label="Show chats"
          inset
          options={[
            { value: "all", label: "All" },
            { value: "needs", label: "Needs you" },
            { value: "human", label: "Staff" },
          ]}
          value={filter}
          onChange={setFilter}
        />
        <AlertsButton />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <PageLoader />
        ) : listed.length === 0 ? (
          <EmptyState
            title={search ? "No chat found" : "No chats here"}
            description={search ? "Try another name, number or word." : "Guest chats from the website and WhatsApp show up here."}
          />
        ) : (
          <ChatList chats={listed} selectedId={selectedId} aiOff={aiOff} onSelect={select} />
        )}
      </div>
    </>
  );
  const chat = selected && (
    <ChatView key={selected.id} chat={selected} aiOff={aiOff(selected)} onBack={wide ? undefined : close} onChanged={loadChats} />
  );

  if (!wide) {
    return (
      <>
        <Card whileHover={{}} className="overflow-hidden">{list}</Card>
        {/* Outside the page, so it covers the top bar and the menu too. */}
        {chat && createPortal(<div className="fixed inset-0 z-50 flex h-[100dvh] flex-col bg-white dark:bg-slate-900">{chat}</div>, document.body)}
      </>
    );
  }
  return (
    <div ref={area} className="min-h-[480px]">
      <Card whileHover={{}} className="grid h-full grid-cols-[360px_minmax(0,1fr)] overflow-hidden">
        <div className="flex min-h-0 flex-col border-r border-slate-100 dark:border-slate-800">{list}</div>
        <div className="flex min-h-0 flex-col">
          {chat || (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-slate-50 p-10 text-center dark:bg-slate-950/50">
              <MessagesSquare className="h-10 w-10 text-slate-300 dark:text-slate-600" aria-hidden />
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Pick a chat to read it.<br />Press Take over to answer the guest yourself.
              </p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

/** Makes an element as tall as the space the page has, below the top bar. */
function useFillHeight(on: boolean) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    const main = el?.closest("main");
    if (!on || !el || !main) return;
    const fill = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(main);
      el.style.height = `${main.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)}px`;
    };
    fill();
    const size = new ResizeObserver(fill);
    size.observe(main);
    return () => size.disconnect();
  }, [on]);
  return ref;
}

function ChatView({ chat, aiOff, onBack, onChanged }: {
  chat: ChatRow;
  /** The WhatsApp AI is switched off, so only staff can answer this chat. */
  aiOff: boolean;
  /** Only on a phone, where the chat covers the list. */
  onBack?: () => void;
  onChanged: () => void;
}) {
  const [messages, setMessages] = React.useState<MessageRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [draft, setDraft] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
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

  const status =
    chat.mode === "human"
      ? `${chat.handler?.full_name ?? "Reception"} is answering`
      : chat.mode === "closed"
      ? "Closed"
      : aiOff
      ? "The WhatsApp AI is off"
      : "The AI is answering";
  const name = chatName(chat);
  const phone = phoneToCall(chat);
  const details = [chat.booking?.booking_number, phone].filter((d) => d && d !== name);
  // The microphone and Send share one place, like in WhatsApp.
  const canRecord = chat.channel === "whatsapp" && !draft.trim();

  return (
    <>
      <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-3 sm:gap-3 md:px-4 dark:border-slate-800">
        {onBack && (
          <Button size="icon" variant="ghost" onClick={onBack} className="-mr-2 h-11 w-11 shrink-0" aria-label="Back to chats">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        )}
        <ChatAvatar chat={chat} className="hidden h-11 w-11 sm:flex" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-slate-900 dark:text-slate-100">{name}</p>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{[status, ...details].join(" · ")}</p>
        </div>
        {phone && <CallButton phone={phone} name={name} onPhone={!!onBack} />}
        {chat.mode === "ai" && (
          <Button
            size="sm"
            className="shrink-0"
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
            className="shrink-0"
            loading={busy}
            aria-label="Hand back to AI"
            onClick={() => call("staff_hand_back_chat", { p_conversation_id: chat.id }, aiOff ? "Handed back. The WhatsApp AI is off, so it will not answer." : "The AI has the chat again")}
          >
            <Bot className="h-4 w-4" /> <span className="sm:hidden">To AI</span><span className="hidden sm:inline">Hand back to AI</span>
          </Button>
        )}
      </div>

      {loading ? <div className="flex-1 bg-slate-50 dark:bg-slate-950/50"><PageLoader rows={3} /></div> : <MessageList messages={messages} />}

      {chat.mode === "human" ? (
        <div className="flex items-end gap-2 border-t border-slate-100 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-800">
          <Textarea
            className={cn("field-sizing-content max-h-40 min-h-12 resize-none rounded-3xl py-3", recording && "hidden")}
            value={draft}
            maxLength={2000}
            rows={1}
            aria-label="Your reply"
            placeholder="Type a reply…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          {canRecord && <VoiceRecorder onSend={sendVoice} onActive={setRecording} disabled={busy} />}
          {!canRecord && (
            <Button size="icon" className="shrink-0" onClick={send} loading={busy} disabled={!draft.trim()} aria-label="Send">
              {!busy && <Send className="h-5 w-5" />}
            </Button>
          )}
        </div>
      ) : chat.mode === "ai" ? (
        <p className="border-t border-slate-100 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {aiOff ? "The AI is off, so this guest is waiting for you. Press Take over to reply." : "Press Take over to reply yourself."}
        </p>
      ) : null}
    </>
  );
}
