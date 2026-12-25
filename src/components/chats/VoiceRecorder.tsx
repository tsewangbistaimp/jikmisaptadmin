import * as React from "react";
import { toast } from "sonner";
import { Mic, Pause, Play, Send, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { clock } from "@/components/chats/clock";
import { toVoiceNote } from "@/lib/ogg-opus";
import { cn } from "@/lib/utils";

// Records a voice message for a WhatsApp guest (chat upgrade, Phase 6):
// record, see the sound wave and time, listen, delete or send. The browser
// asks for the microphone only when staff press the microphone button, and
// it is let go as soon as the recording stops.

/** Keeps a voice note well under WhatsApp's 512 KB for the play button. */
const MAX_SECONDS = 120;
const BITS_PER_SECOND = 32_000;
/** Noise and echo filters cut away the sharp speech sounds (s, t, f), so the
 *  voice gets dull. Nothing plays while recording, so there is no echo to
 *  remove. The automatic volume helps when staff speak far from the phone. */
const MICROPHONE: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: true };
const LEVEL_EVERY_MS = 100;
const BARS = 40;
/** In order: a voice note as it is, one we can wrap, an ordinary audio file. */
const TYPES = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4"];

export interface VoiceRecording {
  /** Sent with every try, so the guest never gets it twice. */
  id: string;
  file: Blob;
}

interface Finished extends VoiceRecording {
  url: string;
  seconds: number;
  voiceNote: boolean;
  levels: number[];
}

interface Running {
  recorder: MediaRecorder;
  release: () => void;
  cancelled: boolean;
}

/** The loudness over time, squeezed or stretched to a fixed number of bars. */
function toBars(levels: number[]): number[] {
  return Array.from({ length: BARS }, (_, i) => {
    const from = Math.floor((i * levels.length) / BARS);
    const part = levels.slice(from, Math.max(from + 1, Math.floor(((i + 1) * levels.length) / BARS)));
    return Math.max(0, ...part);
  });
}

function Wave({ bars, done }: { bars: number[]; done: number }) {
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-[2px] overflow-hidden" aria-hidden>
      {bars.map((level, i) => (
        <span
          key={i}
          className={cn("w-full max-w-1 flex-1 rounded-full", i < done ? "bg-[#c94f47]" : "bg-slate-300 dark:bg-slate-600")}
          style={{ height: `${Math.max(10, Math.min(1, level * 4) * 100)}%` }}
        />
      ))}
    </div>
  );
}

/** Brings the recorder to the middle of a phone screen, clear of the menu
 *  and the round + button. */
const showAll = (el: HTMLElement | null) => el?.scrollIntoView({ block: "center", behavior: "smooth" });

function micProblem(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") return "The microphone is blocked. Allow it for this website in your browser settings.";
  if (name === "NotFoundError") return "No microphone was found.";
  if (name === "NotReadableError") return "Another app is using the microphone.";
  return "Could not start the recording.";
}

export function VoiceRecorder({ onSend, onActive, disabled }: {
  /** Sends it. true when it is in the chat and can be cleared here. */
  onSend: (recording: VoiceRecording) => Promise<boolean>;
  /** Tells the page to hide the text box while recording or listening. */
  onActive: (active: boolean) => void;
  disabled?: boolean;
}) {
  const [stage, setStage] = React.useState<"idle" | "starting" | "recording" | "ready" | "sending">("idle");
  const [seconds, setSeconds] = React.useState(0);
  const [live, setLive] = React.useState<number[]>([]);
  const [finished, setFinished] = React.useState<Finished | null>(null);
  const running = React.useRef<Running | null>(null);
  const gone = React.useRef(false);

  React.useEffect(() => onActive(stage !== "idle" && stage !== "starting"), [stage, onActive]);

  // Leaving the chat stops the microphone and drops the recording.
  React.useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (!running.current) return;
      running.current.cancelled = true;
      running.current.release();
    };
  }, []);
  React.useEffect(() => () => {
    if (finished) URL.revokeObjectURL(finished.url);
  }, [finished]);

  const start = async () => {
    const type = typeof MediaRecorder === "undefined" ? undefined : TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    if (!type || !navigator.mediaDevices) {
      toast.error("This browser can't record. Please use a newer Chrome, Safari or Edge.");
      return;
    }
    setStage("starting");
    let mic: MediaStream | null = null;
    let sound: AudioContext | null = null;
    try {
      sound = new AudioContext();
      mic = await navigator.mediaDevices.getUserMedia({ audio: MICROPHONE });
      if (gone.current) throw new Error("left");
      await sound.resume();
      // Mixed down to one channel: WhatsApp refuses voice notes with two.
      const one = new MediaStreamAudioDestinationNode(sound, { channelCount: 1, channelCountMode: "explicit" });
      const meter = new AnalyserNode(sound, { fftSize: 1024 });
      const source = sound.createMediaStreamSource(mic);
      source.connect(one);
      source.connect(meter);

      const recorder = new MediaRecorder(one.stream, { mimeType: type, audioBitsPerSecond: BITS_PER_SECOND });
      const chunks: Blob[] = [];
      const levels: number[] = [];
      const samples = new Float32Array(meter.fftSize);
      const began = performance.now();
      let length = 0;
      const timer = setInterval(() => {
        meter.getFloatTimeDomainData(samples);
        levels.push(Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length));
        length = (performance.now() - began) / 1000;
        setSeconds(length);
        setLive(levels.slice(-BARS));
        if (length >= MAX_SECONDS && recorder.state === "recording") recorder.stop();
      }, LEVEL_EVERY_MS);

      const openMic = mic;
      const openSound = sound;
      let released = false;
      const run: Running = {
        recorder,
        cancelled: false,
        release: () => {
          if (released) return;
          released = true;
          clearInterval(timer);
          if (recorder.state !== "inactive") recorder.stop();
          openMic.getTracks().forEach((t) => t.stop());
          openSound.close().catch(() => {});
        },
      };
      recorder.ondataavailable = (e) => chunks.push(e.data);
      // The microphone was pulled out: keep what was said so far.
      openMic.getTracks().forEach((t) => (t.onended = () => recorder.state === "recording" && recorder.stop()));
      recorder.onstop = async () => {
        run.release();
        running.current = null;
        if (run.cancelled) return;
        try {
          if (length < 0.5) throw new Error("That was too short. Please record again.");
          const raw = new Blob(chunks, { type });
          const { file, voiceNote } = await toVoiceNote(raw);
          if (gone.current) return;
          setFinished({ id: crypto.randomUUID(), file, voiceNote, seconds: length, levels, url: URL.createObjectURL(raw) });
          setStage("ready");
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not keep the recording.");
          setStage("idle");
        }
      };
      running.current = run;
      recorder.start();
      setSeconds(0);
      setLive([]);
      setStage("recording");
    } catch (err) {
      mic?.getTracks().forEach((t) => t.stop());
      sound?.close().catch(() => {});
      if (gone.current) return;
      toast.error(micProblem(err));
      setStage("idle");
    }
  };

  const drop = () => {
    if (running.current) {
      running.current.cancelled = true;
      running.current.release();
    }
    setFinished(null);
    setStage("idle");
  };

  const send = async () => {
    if (!finished || stage === "sending") return;
    setStage("sending");
    const done = await onSend({ id: finished.id, file: finished.file });
    if (gone.current) return;
    if (done) drop();
    else setStage("ready");
  };

  if (stage === "recording") {
    return (
      <div ref={showAll} className="w-full space-y-2">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" aria-hidden />
          <Wave bars={[...Array<number>(BARS - live.length).fill(0), ...live]} done={0} />
          <span className="shrink-0 text-sm tabular-nums text-slate-700 dark:text-slate-200" aria-label="Recording time">
            {clock(seconds)} / {clock(MAX_SECONDS)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={drop} aria-label="Delete recording">
            <Trash2 className="h-4 w-4" />
          </Button>
          <Button onClick={() => running.current?.recorder.stop()} aria-label="Stop recording">
            <Square className="h-4 w-4" /> Stop
          </Button>
        </div>
      </div>
    );
  }
  if (finished) {
    return <Review recording={finished} sending={stage === "sending"} onDelete={drop} onSend={send} />;
  }
  return (
    <Button variant="outline" onClick={start} loading={stage === "starting"} disabled={disabled} aria-label="Record a voice message">
      <Mic className="h-4 w-4" />
    </Button>
  );
}

function Review({ recording, sending, onDelete, onSend }: {
  recording: Finished;
  sending: boolean;
  onDelete: () => void;
  onSend: () => void;
}) {
  const audio = React.useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [at, setAt] = React.useState(0);
  const bars = React.useMemo(() => toBars(recording.levels), [recording.levels]);

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => toast.error("Could not play the recording here."));
    else el.pause();
  };

  return (
    <div ref={showAll} className="w-full space-y-2">
      <div className="flex items-center gap-2">
        <Wave bars={bars} done={(at / recording.seconds) * BARS} />
        <span className="shrink-0 text-sm tabular-nums text-slate-700 dark:text-slate-200">{clock(recording.seconds)}</span>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" onClick={onDelete} disabled={sending} aria-label="Delete recording">
          <Trash2 className="h-4 w-4" />
        </Button>
        <Button variant="outline" onClick={toggle} aria-label={playing ? "Pause recording" : "Listen to recording"}>
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </Button>
        <Button onClick={onSend} loading={sending}>
          <Send className="h-4 w-4" /> Send
        </Button>
      </div>
      {!recording.voiceNote && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          This browser can&apos;t make a WhatsApp voice note, so the guest gets it as an audio file.
        </p>
      )}
      <audio
        ref={audio}
        src={recording.url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onEnded={() => setAt(0)}
      />
    </div>
  );
}
