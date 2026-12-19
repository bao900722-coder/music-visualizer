"use client";

// The visualizer-studio tool: everything runs in the visitor's browser.
// The audio file is decoded by the visitor's own <audio> element, the canvas
// draws the chosen style from an AnalyserNode, and MediaRecorder captures
// canvas + audio into the export. Nothing is uploaded; the only server call
// is the export counter (POST /api/exports), which is best effort.
//
// DOM contract (tool-specs.json): root carries data-capability +
// data-operation="" and a data-state; the file input carries
// data-tool-input="audio-file" (id/name audio_file for the acceptance upload);
// the style chips carry data-tool-input="visual-style" + data-style/aria-pressed;
// the primary action is .capability-actions button.primary with
// data-jtbd-action; the result lives in ONE [data-tool-output] element.

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type { UiStrings } from "@/lib/ui-strings";
import { formatMessage } from "@/lib/ui-strings";
import { LimitCard, OfferCard, PaywallMoments, type PaywallOffer } from "@/components/Paywall";
import { mayReport, trackSeen } from "@/lib/shipsite-events";
import { accountNow } from "@/components/AccountArea";

type Phase = "idle" | "ready" | "playing" | "recording" | "done";
type Shape = "landscape" | "vertical" | "square";
type Style = "bars" | "waveform" | "circle";
type ErrorKind = "no_file" | "decode_failed" | "record_refused";

const DIMENSIONS: Record<"1080p" | "720p", Record<Shape, [number, number]>> = {
  "1080p": { landscape: [1920, 1080], vertical: [1080, 1920], square: [1080, 1080] },
  "720p": { landscape: [1280, 720], vertical: [720, 1280], square: [720, 720] },
};

// A saved clip shorter than this reads as a glitch, not a video: when the
// stop is pressed almost immediately, the recorder is held until it holds
// this much, then closes and saves. The readout keeps counting meanwhile.
const MIN_RECORD_MS = 1600;

// A real, beat-driven track visitors can try the tool with without having a
// file at hand: "Delusion 32" by Jason Shaw (audionautix.com), CC BY 3.0,
// served from public/audio/. Credited beside the button that loads it.
const EXAMPLE_URL = "/audio/sample-delusion32.mp3";

function pickMime(): string | null {
  const candidates = [
    // A muxer that says "mp4" but silently drops the audio track (headless
    // Chromium does) must never win: prefer mime types with an explicit audio
    // codec, and fall back to bare mp4 only after the opus webms.
    'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
    'video/mp4;codecs="vp9,opus"',
    'video/mp4;codecs="avc1,opus"',
    'video/webm;codecs="vp9,opus"',
    'video/webm;codecs="vp8,opus"',
    "video/mp4",
    "video/webm",
  ];
  if (typeof MediaRecorder === "undefined") return null;
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

function fmtTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function humanSize(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

type Live = { freq: Uint8Array; wave: Uint8Array };

function drawFrame(ctx: CanvasRenderingContext2D, w: number, h: number, style: Style, live: Live | null, ts: number): void {
  ctx.fillStyle = "#142120";
  ctx.fillRect(0, 0, w, h);
  if (style === "bars") {
    const count = 56;
    const gap = Math.max(2, w * 0.004);
    const bw = (w - gap * (count + 1)) / count;
    const base = h * 0.86;
    for (let i = 0; i < count; i++) {
      let v: number;
      if (live) {
        v = live.freq[Math.min(live.freq.length - 1, Math.floor(Math.pow(i / count, 1.6) * live.freq.length))] / 255;
      } else {
        v = 0.14 + 0.12 * (0.5 + 0.5 * Math.sin(ts / 900 + i * 0.5)) * (0.6 + 0.4 * Math.sin(ts / 2300 + i * 0.13));
      }
      const bh = Math.max(h * 0.02, v * base * 0.9);
      const x = gap + i * (bw + gap);
      const grad = ctx.createLinearGradient(0, base - bh, 0, base);
      grad.addColorStop(0, "#7ee9d6");
      grad.addColorStop(1, "#2fae9a");
      ctx.fillStyle = grad;
      ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, v * 1.6 + 0.15);
      ctx.fillRect(x, base - bh, bw, bh);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#234038";
    ctx.fillRect(0, base + 2, w, Math.max(1, h * 0.003));
  } else if (style === "waveform") {
    const mid = h / 2;
    const lines: Array<[number, number, string]> = [
      [1, 0.18, "#2fae9a"],
      [0.5, 0.35, "#2fae9a"],
      [1, 1, "#7ee9d6"],
    ];
    for (const [amp, alpha, color] of lines) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, h * 0.0045 * amp);
      ctx.beginPath();
      const n = Math.max(2, Math.floor(w / 3));
      for (let k = 0; k <= n; k++) {
        const x = (k / n) * w;
        let v: number;
        if (live) {
          const i = Math.min(live.wave.length - 1, Math.floor((k / n) * live.wave.length));
          v = ((live.wave[i] - 128) / 128) * amp;
        } else {
          v = Math.sin((x / w) * Math.PI * 6 + ts / 1400) * (0.07 + 0.04 * Math.sin(ts / 1900)) * amp;
        }
        const y = mid + v * h * 0.38;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else {
    const cx = w / 2;
    const cy = h / 2;
    const r0 = Math.min(w, h) * 0.15;
    const spikes = 96;
    let bass = 0;
    ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.0035);
    for (let i = 0; i < spikes; i++) {
      let v: number;
      if (live) {
        v = live.freq[Math.min(live.freq.length - 1, Math.floor((i / spikes) * 340) + 2)] / 255;
      } else {
        v = 0.12 + 0.1 * (0.5 + 0.5 * Math.sin(ts / 1100 + (i % 8) * 0.8));
      }
      if (i < spikes / 6) bass += v;
      const a = (i / spikes) * Math.PI * 2 - Math.PI / 2;
      const len = r0 * (0.25 + v * 1.5);
      ctx.strokeStyle = "#57d7c2";
      ctx.globalAlpha = 0.4 + 0.6 * Math.min(1, v * 1.8 + 0.2);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const pr = r0 * (1 + (bass / (spikes / 6)) * 0.4 + (live ? 0 : 0.05 * Math.sin(ts / 800)));
    ctx.beginPath();
    ctx.arc(cx, cy, pr, 0, Math.PI * 2);
    ctx.fillStyle = "#16302b";
    ctx.fill();
    ctx.strokeStyle = "#2fae9a";
    ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.004);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r0 * 0.45, 0, Math.PI * 2);
    ctx.fillStyle = "#57d7c2";
    ctx.fill();
  }
}

export default function VisualizerStudio({
  ui,
  lang,
  // The page's own decision (lib/site-config.json: publicSalesAllowed).
  // False at the free-first launch: the offer cards below never render, so
  // nothing links into /api/pay, and a quiet trust line takes their place.
  payLive = false,
}: {
  ui: UiStrings;
  lang: string;
  payLive?: boolean;
}) {
  const t = ui;
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<{ kind: ErrorKind; message: string } | null>(null);
  const [file, setFile] = useState<{ name: string } | null>(null);
  const [duration, setDuration] = useState(0);
  const [style, setStyle] = useState<Style>("bars");
  const [shape, setShape] = useState<Shape>("landscape");
  const [res, setRes] = useState<"1080p" | "720p">("1080p");
  const [resLimit, setResLimit] = useState(false);
  const [quotaHit, setQuotaHit] = useState(false);
  const [remaining, setRemaining] = useState<{ left: number; limit: number } | null>(null);
  const [video, setVideo] = useState<{ url: string; name: string; bytes: number; ext: string; seconds: number } | null>(null);
  const [recSecs, setRecSecs] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const destRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sliderRef = useRef<HTMLInputElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const seekingRef = useRef(false);
  const phaseRef = useRef<Phase>("idle");
  const styleRef = useRef<Style>("bars");
  const durationRef = useRef(0);
  const fileUrlRef = useRef<string | null>(null);
  const videoUrlRef = useRef<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string | null>(null);
  const recStartRef = useRef<number | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const fileRef = useRef<{ name: string } | null>(null);

  phaseRef.current = phase;
  styleRef.current = style;
  durationRef.current = duration;
  fileRef.current = file;

  const styleOptions = [
    { key: "bars" as Style, label: t.styleBars },
    { key: "waveform" as Style, label: t.styleWaveform },
    { key: "circle" as Style, label: t.styleCircle },
  ];
  const styleLabel = style === "bars" ? t.styleBars : style === "waveform" ? t.styleWaveform : t.styleCircle;

  const dims = DIMENSIONS[res][shape];

  // The pricing contract's entry offer: Pro's first month at $3.50, then
  // $7/month (new customers only). The cards take it as data, never a typed
  // price.
  const OFFER: PaywallOffer = {
    id: "pro-intro",
    tierId: "pro",
    button: t.offerEntryButton,
    terms: t.offerEntryTerms,
    href: "/api/pay/checkout?plan=pro",
  };

  // Funnel measurement (exp-20261217-measure-trust): this tool reports its own
  // task steps — its root carries data-shipsite-manual-tasks, so the kit's
  // automatic state watcher stays out of the way. task_start when an audio
  // file is chosen, task_complete on a successful export, task_error when a
  // started run fails.
  const taskOpenRef = useRef(false);
  const taskStartedRef = useRef(false);
  const fail = useCallback((kind: ErrorKind, message: string) => {
    if (mayReport() && taskOpenRef.current) {
      taskOpenRef.current = false;
      trackSeen("task_error", { reason: kind });
    }
    setError({ kind, message });
  }, []);

  const pickFile = useCallback((picked: File | undefined | null, sample = false) => {
    if (!picked || !picked.size) return;
    setError(null);
    setQuotaHit(false);
    if (mayReport() && !sample) {
      taskOpenRef.current = true;
      trackSeen("task_start", taskStartedRef.current ? { retry: true } : {});
      taskStartedRef.current = true;
    }
    setRemaining(null);
    setVideo((v) => {
      if (v) URL.revokeObjectURL(v.url);
      return null;
    });
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current);
    const url = URL.createObjectURL(picked);
    fileUrlRef.current = url;
    const a = audioRef.current;
    if (a) {
      a.src = url;
      a.load();
    }
    setFile({ name: picked.name });
    setDuration(0);
    setPhase("ready");
  }, []);

  // Loads the site's own CC BY sample into the same pipeline a picked file
  // takes, so the tool shows a real result to a visitor who arrived empty-handed.
  const loadExample = useCallback(async () => {
    try {
      const res = await fetch(EXAMPLE_URL);
      if (!res.ok) return fail("decode_failed", t.toolErrorDecode);
      const blob = await res.blob();
      pickFile(new File([blob], "Delusion 32 (sample).mp3", { type: "audio/mpeg" }), true);
    } catch {
      fail("decode_failed", t.toolErrorDecode);
    }
  }, [fail, pickFile, t.toolErrorDecode]);

  const ensureGraph = useCallback(async (): Promise<boolean> => {
    const a = audioRef.current;
    if (!a) return false;
    if (!ctxRef.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return false;
      const ctx = new AC();
      const source = ctx.createMediaElementSource(a);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.82;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      const dest = ctx.createMediaStreamDestination();
      analyser.connect(dest);
      ctxRef.current = ctx;
      analyserRef.current = analyser;
      destRef.current = dest;
    }
    return true;
  }, []);

  const togglePlay = useCallback(async () => {
    const a = audioRef.current;
    if (!a || !fileRef.current) {
      fail("no_file", t.toolErrorNoFile);
      fileInputRef.current?.focus();
      return;
    }
    setError(null);
    if (phaseRef.current === "playing") {
      a.pause();
      setPhase("ready");
      return;
    }
    const ok = await ensureGraph();
    if (!ok) return;
    const ctx = ctxRef.current;
    if (ctx && ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        /* the next press retries */
      }
    }
    if (a.ended || (durationRef.current > 0 && a.currentTime >= durationRef.current - 0.05)) a.currentTime = 0;
    try {
      await a.play();
      setPhase("playing");
    } catch {
      /* the next press retries */
    }
  }, [ensureGraph, fail, t.toolErrorNoFile]);

  const logExport = useCallback(
    (format: string) => {
      fetch("/api/exports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resolution: res === "720p" ? 720 : 1080, format }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { exports_used?: number; exports_remaining?: number; exports_limit?: number } | null) => {
          if (!d || typeof d.exports_remaining !== "number") return;
          setRemaining({ left: d.exports_remaining, limit: typeof d.exports_limit === "number" ? d.exports_limit : 30 });
          if (d.exports_remaining <= 0) setQuotaHit(true);
        })
        .catch(() => {
          /* the counter is best effort; the export itself is done */
        });
    },
    [res],
  );

  const finishRecording = useCallback(() => {
    const mime = mimeRef.current ?? "video/webm";
    const blob = new Blob(chunksRef.current, { type: mime });
    if (!blob.size) {
      fail("record_refused", t.toolErrorRecord);
      setPhase("ready");
      return;
    }
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    const url = URL.createObjectURL(blob);
    videoUrlRef.current = url;
    const ext = mime.includes("mp4") ? "mp4" : "webm";
    const base = (fileRef.current?.name ?? "song").replace(/\.[^.]+$/, "");
    const elapsed = recStartRef.current ? Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000)) : 1;
    setVideo({ url, name: `${base}-visualizer.${ext}`, bytes: blob.size, ext, seconds: elapsed });
    // "Stop and save" is the save action itself: hand the visitor the file
    // the moment the recording closes (the download link below stays too).
    const save = document.createElement("a");
    save.href = url;
    save.download = `${base}-visualizer.${ext}`;
    document.body.appendChild(save);
    save.click();
    save.remove();
    setPhase("done");
    if (mayReport()) {
      taskOpenRef.current = false;
      trackSeen("task_complete", {});
      // The paid lane first runs (A24): a paying visitor's first successful export.
      const account = accountNow();
      if (account.status === "signed-in" && account.plan !== "free") trackSeen("first_paid_use", { plan: account.plan });
    }
    logExport(ext);
  }, [fail, logExport, t.toolErrorRecord]);

  const startRecording = useCallback(async () => {
    if (!fileRef.current || !audioRef.current) {
      fail("no_file", t.toolErrorNoFile);
      fileInputRef.current?.focus();
      return;
    }
    const canvas = canvasRef.current;
    const mime = pickMime();
    if (!mime || !canvas || typeof canvas.captureStream !== "function") {
      fail("record_refused", t.toolErrorRecord);
      return;
    }
    setError(null);
    try {
      const ok = await ensureGraph();
      if (!ok) throw new Error("no audio graph");
      const ctx = ctxRef.current;
      if (ctx && ctx.state === "suspended") {
        try {
          await ctx.resume();
        } catch {
          /* keep going */
        }
      }
      const a = audioRef.current;
      if (a && a.paused) {
        if (a.ended || (durationRef.current > 0 && a.currentTime >= durationRef.current - 0.05)) a.currentTime = 0;
        await a.play();
      }
      const stream = canvas.captureStream(30);
      destRef.current?.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 9_000_000, audioBitsPerSecond: 192_000 });
      chunksRef.current = [];
      rec.ondataavailable = (event) => {
        if (event.data && event.data.size) chunksRef.current.push(event.data);
      };
      rec.onstop = finishRecording;
      recorderRef.current = rec;
      mimeRef.current = mime;
      recStartRef.current = Date.now();
      rec.start(1000);
      setRecSecs(0);
      setPhase("recording");
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      recTimerRef.current = window.setInterval(() => {
        setRecSecs(Math.floor((Date.now() - (recStartRef.current ?? Date.now())) / 1000));
      }, 500);
    } catch {
      fail("record_refused", t.toolErrorRecord);
    }
  }, [ensureGraph, fail, finishRecording, t.toolErrorNoFile, t.toolErrorRecord]);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") {
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      return;
    }
    if (stopTimerRef.current) {
      // A hold toward the minimum length is already running; nothing to do.
      return;
    }
    // The hold: a stop pressed within the first second and a half still
    // saves a clip of MIN_RECORD_MS, so the file always holds real music.
    // The readout keeps counting while it runs and nothing else changes.
    const held = MIN_RECORD_MS - (Date.now() - (recStartRef.current ?? Date.now()));
    if (held > 0) {
      stopTimerRef.current = window.setTimeout(() => {
        stopTimerRef.current = null;
        if (recTimerRef.current) {
          window.clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }
        if (rec.state !== "inactive") rec.stop();
      }, held);
      return;
    }
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    rec.stop();
  }, []);

  const onMeta = () => {
    const a = audioRef.current;
    if (!a) return;
    if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration);
  };

  const onAudioError = () => {
    if (!fileRef.current) return;
    setFile(null);
    setDuration(0);
    setPhase("idle");
    fail("decode_failed", t.toolErrorDecode);
  };

  const onEnded = () => {
    // The video is the song: when the song ends during a recording, the
    // recorder closes and saves by itself, so the file's length matches
    // the song's length and the result lands without a further press.
    if (recorderRef.current && recorderRef.current.state === "recording") {
      stopRecording();
      return;
    }
    setPhase((p) => (p === "playing" ? "done" : p));
  };

  const onSeek = (event: ChangeEvent<HTMLInputElement>) => {
    const a = audioRef.current;
    const d = durationRef.current;
    if (!a || !d) return;
    a.currentTime = (Number(event.target.value) / 1000) * d;
  };

  // One render loop: the canvas redraws every frame (the idle spectrum
  // breathes; playback drives it from the analyser) and the seek slider and
  // time readout track the audio without re-rendering.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const c2d = canvas.getContext("2d");
    if (!c2d) return;
    const freq = new Uint8Array(1024);
    const wave = new Uint8Array(2048);
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const draw = (ts: number) => {
      raf = window.requestAnimationFrame(draw);
      const analyser = analyserRef.current;
      const p = phaseRef.current;
      let live: Live | null = null;
      if (analyser && (p === "playing" || p === "recording")) {
        analyser.getByteFrequencyData(freq);
        analyser.getByteTimeDomainData(wave);
        live = { freq, wave };
      }
      drawFrame(c2d, canvas.width, canvas.height, styleRef.current, live, reduce ? 4200 : ts);
      const a = audioRef.current;
      if (a && sliderRef.current && timeRef.current) {
        const d = durationRef.current || (Number.isFinite(a.duration) ? a.duration : 0);
        const cur = a.currentTime || 0;
        if (!seekingRef.current) {
          sliderRef.current.value = String(d > 0 ? Math.min(1000, Math.max(0, (cur / d) * 1000)) : 0);
        }
        timeRef.current.textContent = `${fmtTime(cur)} / ${fmtTime(d)}`;
      }
    };
    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = dims[0];
    canvas.height = dims[1];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dims[0], dims[1]]);

  useEffect(
    () => () => {
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      if (stopTimerRef.current) window.clearTimeout(stopTimerRef.current);
      if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current);
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
      if (ctxRef.current) ctxRef.current.close().catch(() => { /* the page is leaving */ });
    },
    [],
  );

  const kitState = error ? "error" : phase === "recording" || phase === "playing" ? "working" : phase === "done" ? "result" : phase;

  const status = error
    ? error.message
    : video
      ? formatMessage(t.toolStatusDone, { format: video.ext.toUpperCase(), duration: fmtTime(video.seconds), size: humanSize(video.bytes) })
      : phase === "recording"
        ? formatMessage(t.toolStatusRecording, { seconds: String(recSecs) })
        : phase === "playing"
          ? formatMessage(t.toolStatusPlaying, { style: styleLabel })
          : file
            ? formatMessage(t.toolStatusReady, { name: file.name, duration: fmtTime(duration), style: styleLabel })
            : t.toolStatusEmpty;

  return (
    <section
      id="tool"
      className="ss-tool"
      data-capability="visualizer-export"
      data-operation="visualizer-export"
      data-shipsite-manual-tasks="true"
      data-state={kitState}
      data-error={error ? error.kind : undefined}
      data-task-reason={error ? error.kind : undefined}
      aria-label={t.toolAriaLabel}
    >
      <PaywallMoments>
        <div className="mvz-body">
          <div className="ss-tool-part">
            <div
              className={dragOver ? "ss-drop dragover" : "ss-drop"}
              role="group"
              aria-label={t.toolAudioLabel}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                pickFile(e.dataTransfer.files?.[0]);
              }}
            >
              <strong>{t.toolDropTitle}</strong>
              <span className="ss-drop-hint">{t.toolDropFormats}</span>
              {file ? <span className="file-chip">{file.name} · {fmtTime(duration)}</span> : null}
              <label className="ss-choose">
                <input
                  ref={fileInputRef}
                  id="audio_file"
                  name="audio_file"
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.aac,.oga"
                  data-tool-input="audio-file"
                  className="ss-file-input"
                  title="audio_file"
                  onChange={(e) => pickFile(e.target.files?.[0])}
                />
                {file ? t.toolReplace : t.toolChooseFile}
              </label>
              <div className="ss-example-row">
                <button type="button" className="ss-example" data-shipsite-example data-shipsite-sample onClick={() => void loadExample()}>
                  {t.toolExample}
                </button>
              </div>
            </div>
            <div className="ss-field">
              <span className="ss-field-label" id="mvz-style-label">{t.toolStyleLabel}</span>
              <div
                id="mvz-style"
                role="radiogroup"
                aria-label={t.toolStyleLabel}
                aria-labelledby="mvz-style-label"
                className="mvz-style-group"
                data-tool-input="visual-style"
                tabIndex={-1}
              >
                {styleOptions.map((s) => (
                  <label
                    key={s.key}
                    className={"style-chip" + (style === s.key ? " style-chip-on" : "")}
                    data-style={s.key}
                    aria-pressed={style === s.key ? "true" : "false"}
                  >
                    <input
                      type="radio"
                      className="ss-radio-input"
                      name="visual-style"
                      value={s.key}
                      checked={style === s.key}
                      onChange={() => setStyle(s.key)}
                    />
                    <span>{s.label}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="capability-actions ss-transport">
              <button
                type="button"
                className="ss-primary primary"
                data-jtbd-action="record"
                aria-disabled={file ? undefined : true}
                onClick={() => {
                  void (phase === "recording" ? stopRecording() : startRecording());
                }}
              >
                {phase === "recording" ? t.toolStop : file ? t.toolRecord : t.toolNotReady}
              </button>
              <button
                type="button"
                className="ss-secondary"
                aria-disabled={file ? undefined : true}
                onClick={() => {
                  void togglePlay();
                }}
                aria-label={phase === "playing" ? t.toolAudioPauseLabel : t.toolAudioPlayLabel}
              >
                {file ? (phase === "playing" ? t.toolPause : t.toolPlay) : t.toolNotReady}
              </button>
              {phase === "recording" ? (
                <span className="viz-rec" role="status">
                  <span className="viz-rec-dot" aria-hidden="true" />
                  <span className="viz-rec-label">{t.toolRec}</span>
                  <span className="viz-rec-secs">{fmtTime(recSecs)}</span>
                </span>
              ) : null}
            </div>
            <audio ref={audioRef} preload="metadata" aria-hidden="true" onLoadedMetadata={onMeta} onError={onAudioError} onEnded={onEnded} />
          </div>
          <div className="ss-tool-part">
            <div className="viz-canvas-wrap">
              <canvas ref={canvasRef} className="viz-canvas" role="img" aria-label={t.toolCanvasLabel} />
            </div>
            <div className="viz-seek-row">
              <input
                ref={sliderRef}
                type="range"
                className="viz-seek"
                min={0}
                max={1000}
                step={1}
                defaultValue={0}
                aria-label={t.toolSeekLabel}
                disabled={!file || !duration}
                onPointerDown={() => {
                  seekingRef.current = true;
                }}
                onPointerUp={() => {
                  seekingRef.current = false;
                }}
                onChange={onSeek}
              />
              <span ref={timeRef} className="viz-time">0:00 / 0:00</span>
            </div>
            <p className={error ? "viz-status viz-error" : "viz-status"} data-tool-output aria-live="polite">
              {status}
            </p>
            {video ? (
              <div className="viz-arrive">
                <a className="ss-primary viz-download" href={video.url} download={video.name} data-shipsite-export={video.ext}>
                  {t.toolDownload}
                </a>
                {remaining ? (
                  <p className="viz-note">{formatMessage(t.toolStatusExported, { n: String(remaining.left), m: String(remaining.limit) })}</p>
                ) : null}
                <p className="viz-note">{t.askPre} <a href="/contact/">{t.askContactLink}</a>{t.trustEnd}</p>
              </div>
            ) : null}
            {video && !quotaHit && payLive ? (
              <OfferCard
                moment="export"
                offer={OFFER}
                title={t.offerExportTitle}
                bullets={[t.offerExportB1, t.offerExportB2, t.offerExportB3]}
                workaround={t.offerExportAside}
                trust={<>{t.trustRefundPre} <a href="/refund/">{t.trustRefundLink}</a> {t.trustRefundPost} <a href="/contact/">{t.trustContactLink}</a>{t.trustEnd}</>}
                headingLevel={3}
              />
            ) : null}
            {video && quotaHit && payLive ? (
              <LimitCard
                offer={OFFER}
                title={t.limitQuotaTitle}
                limit={{ free: 30, paid: 120, unit: "export" }}
                formatValue={(v) => String(v)}
                freeLabel={t.limitFreeLabel}
                paidLabel={t.limitPaidLabel}
                workaround={t.limitQuotaWorkaround}
                lang={lang}
              />
            ) : null}
            {video && !payLive ? (
              <p className="viz-note">{t.trustRefundPre} <a href="/refund/">{t.trustRefundLink}</a> {t.trustRefundPost} <a href="/contact/">{t.trustContactLink}</a>{t.trustEnd}</p>
            ) : null}
          </div>
        </div>
        <details className="ss-tool-more">
          <summary>{t.toolMoreOptions}</summary>
          <div className="ss-tool-part mvz-more">
            <div className="ss-field">
              <label className="ss-field-label" htmlFor="mvz-shape">{t.toolFormatLabel}</label>
              <select id="mvz-shape" className="ss-field" value={shape} onChange={(e) => setShape(e.target.value as Shape)}>
                <option value="landscape">{t.toolShapeLandscape}</option>
                <option value="vertical">{t.toolShapeVertical}</option>
                <option value="square">{t.toolShapeSquare}</option>
              </select>
            </div>
            <div className="ss-field">
              <label className="ss-field-label" htmlFor="mvz-res">{t.toolResolutionLabel}</label>
              <select
                id="mvz-res"
                className="ss-field"
                value={res}
                aria-describedby={resLimit ? "mvz-res-limit" : undefined}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "4K") {
                    setResLimit(true);
                  } else {
                    setResLimit(false);
                    setRes(v as "1080p" | "720p");
                  }
                }}
              >
                <option value="1080p">{t.toolRes1080}</option>
                <option value="720p">{t.toolRes720}</option>
                <option value="4K">{t.toolRes4k}</option>
              </select>
              {resLimit ? (
                <LimitCard
                  offer={OFFER}
                  title={t.limit4kTitle}
                  limit={{ free: 1080, paid: 2160, unit: "p" }}
                  formatValue={(v) => (v >= 2160 ? "4K" : `${v}p`)}
                  freeLabel={t.limitFreeLabel}
                  paidLabel={t.limitPaidLabel}
                  workaround={t.limit4kWorkaround}
                  lang={lang}
                  id="mvz-res-limit"
                />
              ) : null}
            </div>
            <p className="opt-note">{t.toolOptNote}</p>
            <p className="ss-example-credit" data-shipsite-example-credit>
              {t.toolSamplePrefix}{" "}
              <a href="https://commons.wikimedia.org/wiki/File:Audionautix-com-ccby-delusion32.mp3" target="_blank" rel="noopener noreferrer">“Delusion 32”</a>
              {" "}by{" "}
              <a href="https://audionautix.com" target="_blank" rel="noopener noreferrer">Jason Shaw</a>,{" "}
              <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">CC BY 3.0</a>
            </p>
          </div>
        </details>
      </PaywallMoments>
    </section>
  );
}
