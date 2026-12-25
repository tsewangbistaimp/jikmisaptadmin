import * as React from "react";
import { AlertCircle, Loader2, Pause, Play } from "lucide-react";
import { clock } from "@/components/chats/clock";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

// A WhatsApp voice message from a guest or from staff (chat upgrade, Phases 4
// and 6): play, pause and progress. The recording is in the private "chat-audio" folder, so the
// browser gets a link that only staff can ask for and that expires.

const LINK_SECONDS = 60 * 60;
/** A recording still "saving" after this long was probably never saved. */
const SAVING_TOO_LONG_MS = 2 * 60 * 1000;

/** Only one recording plays at a time. */
let nowPlaying: HTMLAudioElement | null = null;

export interface VoiceMessageProps {
  status: "saving" | "ready" | "failed";
  path: string | null;
  /** The length, if the server could read it. */
  seconds: number | null;
  createdAt: string;
  /** On the dark bubble of a staff message. */
  onDark?: boolean;
}

export function VoiceMessage({ status, path, seconds, createdAt, onDark }: VoiceMessageProps) {
  if (status === "ready" && path) return <Player path={path} seconds={seconds} onDark={onDark} />;
  const lost = status !== "saving" || Date.now() - new Date(createdAt).getTime() > SAVING_TOO_LONG_MS;
  return lost ? (
    <span className="flex items-start gap-2 text-sm">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
      Voice message. We could not save the recording. Please ask the guest to send it again.
    </span>
  ) : (
    <span className="flex items-center gap-2 text-sm">
      <Loader2 className="h-4 w-4 animate-spin" /> Voice message, saving…
    </span>
  );
}

function Player({ path, seconds, onDark }: { path: string; seconds: number | null; onDark?: boolean }) {
  const audio = React.useRef<HTMLAudioElement>(null);
  const [url, setUrl] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [at, setAt] = React.useState(0);
  const [length, setLength] = React.useState(seconds ?? 0);
  const [problem, setProblem] = React.useState(false);
  // One new link per press: a file this browser can't play fails every time.
  const renewed = React.useRef(false);
  // Staff pressed play and are waiting for a new link.
  const waiting = React.useRef(false);

  const getLink = React.useCallback(async () => {
    const { data } = await supabase.storage.from("chat-audio").createSignedUrl(path, LINK_SECONDS);
    if (data) setUrl(data.signedUrl);
    else setProblem(true);
  }, [path]);

  // The link is ready before staff press play: phones only allow sound that
  // starts right from a tap.
  React.useEffect(() => {
    getLink();
  }, [getLink]);

  React.useEffect(() => {
    if (!url || !waiting.current) return;
    waiting.current = false;
    // If the phone refuses, staff just press play once more.
    audio.current?.play().catch(() => {});
  }, [url]);

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    if (nowPlaying !== el) nowPlaying?.pause();
    nowPlaying = el;
    setProblem(false);
    if (!url) {
      waiting.current = true;
      getLink();
      return;
    }
    renewed.current = false;
    if (el.error) el.load();
    // A failure also arrives in onError.
    el.play().catch(() => {});
  };

  return (
    <div className="w-60 max-w-full">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pause voice message" : "Play voice message"}
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
            onDark
              ? "bg-white text-slate-900 hover:bg-slate-200"
              : "bg-slate-900 text-white hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300",
          )}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
        </button>
        <div className="min-w-0 flex-1">
          <input
            type="range"
            min={0}
            max={length || 1}
            step={0.1}
            value={Math.min(at, length || 1)}
            aria-label="Position in the voice message"
            onChange={(e) => {
              const to = Number(e.target.value);
              if (audio.current) audio.current.currentTime = to;
              setAt(to);
            }}
            className={cn("block h-4 w-full cursor-pointer", onDark ? "accent-white" : "accent-slate-900 dark:accent-slate-100")}
          />
          <span className={cn("text-[11px] tabular-nums", onDark ? "text-slate-300" : "text-slate-500 dark:text-slate-400")}>
            {clock(at)}{length > 0 ? ` / ${clock(length)}` : ""}
          </span>
        </div>
      </div>
      {problem && (
        <p className={cn("mt-1.5 text-xs", onDark ? "text-red-300" : "text-red-600 dark:text-red-400")}>
          Could not play it here. Press play to try again
          {url && (
            <>
              , or{" "}
              <a href={url} target="_blank" rel="noreferrer" className="underline">
                open the file
              </a>
            </>
          )}
          .
        </p>
      )}
      <audio
        ref={audio}
        src={url ?? undefined}
        preload={seconds ? "none" : "metadata"}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration);
        }}
        onEnded={() => setAt(0)}
        onError={() => {
          // Often the link expired. With a new one it goes on by itself.
          if (!renewed.current) {
            renewed.current = true;
            waiting.current = playing;
            getLink();
            return;
          }
          setPlaying(false);
          setProblem(true);
        }}
      />
    </div>
  );
}
