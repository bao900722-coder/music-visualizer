"use client";

// The visualizer-render tool: everything runs in the visitor's browser.
// The audio file is decoded by the visitor's own <audio> element, the canvas
// draws the chosen style from an AnalyserNode, and MediaRecorder captures
// canvas + audio into the export. Nothing is uploaded; the only server call
// is the export counter (POST /api/exports), which is best effort.
//
// DOM contract (tool-specs.json): root carries data-capability=
// "visualizer-render" with data-operation="render" and a data-state; the one file
// input carries data-tool-input="audio-file" (its title names audio_file,
// which the acceptance probe's upload lookup falls back to); the style
// select carries data-tool-input="style" and data-input="style"; the
// aspect-ratio select carries data-tool-input="aspect-ratio"; the record
// action carries [data-tool-primary] and keeps "Record & download" in its
// accessible name while recording (pressing it stops and saves); the
// preview transport carries data-action="preview"; the result lives in ONE
// [data-tool-output] element.

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type { UiStrings } from "@/lib/ui-strings";
import { formatMessage } from "@/lib/ui-strings";
import { LimitCard, OfferCard, PaywallMoments, type PaywallOffer } from "@/components/Paywall";
import { mayReport, trackSeen } from "@/lib/shipsite-events";
import { accountNow } from "@/components/AccountArea";

type Phase = "idle" | "ready" | "playing" | "recording" | "done";
type Aspect = "16:9" | "9:16" | "1:1";
type Style = "bars" | "wave" | "radial";
type ErrorKind = "no_file" | "decode_failed" | "record_refused";

// Free exports are 1080p at 30 fps for everyone (tool-specs.json); the
// visitor's own choice is the aspect ratio the platform is for.
const DIMENSIONS: Record<Aspect, [number, number]> = {
  "16:9": [1920, 1080],
  "9:16": [1080, 1920],
  "1:1": [1080, 1080],
};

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

const PHOSPHOR = { ground: "#0a1815", lime: "#d9f25a", mint: "#6fd3bd", dim: "#1d3a31", baseline: "#2c4a40" } as const;

function drawFrame(ctx: CanvasRenderingContext2D, w: number, h: number, style: Style, live: Live | null, ts: number, sens = 1): void {
  ctx.fillStyle = PHOSPHOR.ground;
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
      v = Math.min(1, v * sens);
      const bh = Math.max(h * 0.02, v * base * 0.9);
      const x = gap + i * (bw + gap);
      const grad = ctx.createLinearGradient(0, base - bh, 0, base);
      grad.addColorStop(0, PHOSPHOR.lime);
      grad.addColorStop(1, PHOSPHOR.mint);
      ctx.fillStyle = grad;
      ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, v * 1.6 + 0.15);
      ctx.fillRect(x, base - bh, bw, bh);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = PHOSPHOR.baseline;
    ctx.fillRect(0, base + 2, w, Math.max(1, h * 0.003));
  } else if (style === "wave") {
    const mid = h / 2;
    const lines: Array<[number, number, string]> = [
      [1, 0.18, PHOSPHOR.mint],
      [0.5, 0.35, PHOSPHOR.mint],
      [1, 1, PHOSPHOR.lime],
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
        const y = mid + v * h * 0.38 * sens;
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
      const len = r0 * (0.25 + v * 1.5 * sens);
      ctx.strokeStyle = PHOSPHOR.mint;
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
    ctx.fillStyle = PHOSPHOR.dim;
    ctx.fill();
    ctx.strokeStyle = PHOSPHOR.lime;
    ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.004);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r0 * 0.45, 0, Math.PI * 2);
    ctx.fillStyle = PHOSPHOR.lime;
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
  const [aspect, setAspect] = useState<Aspect>("16:9");
  const [quotaHit, setQuotaHit] = useState(false);
  const [remaining, setRemaining] = useState<{ left: number; limit: number } | null>(null);
  const [video, setVideo] = useState<{ url: string; name: string; bytes: number; ext: string; seconds: number } | null>(null);
  const [recSecs, setRecSecs] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  // Set when the record press could not build a recorder (no MediaRecorder
  // in this browser): the run degrades to a live preview instead of erroring.
  const [degraded, setDegraded] = useState(false);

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
  const recFloorRef = useRef<number | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const degradedRef = useRef(false);
  const fileRef = useRef<{ name: string } | null>(null);
  // One stable id per logical export job, minted when the recording starts and
  // sent with its completion report so settlement is one row per job (retries
  // and replay dedupe to the same id).
  const exportJobRef = useRef<string | null>(null);

  phaseRef.current = phase;
  styleRef.current = style;
  durationRef.current = duration;
  fileRef.current = file;

  const styleOptions = [
    { key: "bars" as Style, label: t.styleFrequencyBars },
    { key: "wave" as Style, label: t.styleWaveform },
    { key: "radial" as Style, label: t.styleRadialCircle },
  ];
  const styleLabel = style === "bars" ? t.styleFrequencyBars : style === "wave" ? t.styleWaveform : t.styleRadialCircle;

  const dims = DIMENSIONS[aspect];

  // The pricing contract's entry offer: Creator's first month at $1 (new
  // customers, once), then $7.99/mo. The cards take it as data, never a typed
  // price; the Release Pass stays the one-off option on the pricing page.
  const OFFER: PaywallOffer = {
    id: "creator-intro",
    tierId: "creator",
    button: t.offerEntryButton,
    terms: t.offerEntryTerms,
    href: "/api/pay/checkout?plan=creator",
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
    degradedRef.current = false;
    setDegraded(false);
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
        body: JSON.stringify({ resolution: 1080, format, job_id: exportJobRef.current }),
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
    [],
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
    setPhase("done");
    if (mayReport()) {
      taskOpenRef.current = false;
      trackSeen("task_complete", {});
      // The paid lane first runs (A24): a paying visitor's first successful export.
      const account = accountNow();
      if (account.status === "signed-in" && account.plan !== "free") trackSeen("first_paid_use", { plan: account.plan });
    }
    logExport(ext);
    // "Record & download": the press that stops the recorder also hands the
    // finished file to the browser, so the save happens in that one gesture
    // (auto-stop at the song's end saves the same way; the visible link
    // below stays as the way to take the file again).
    const save = document.createElement("a");
    save.href = url;
    save.download = `${base}-visualizer.${ext}`;
    document.body.appendChild(save);
    save.click();
    save.remove();
  }, [fail, logExport, t.toolErrorRecord]);

  // Browsers without MediaRecorder (older WebKit builds among them) cannot
  // save the canvas to a video file, but the visualizer itself still plays.
  // Instead of an error the record press gives that degraded result: the
  // preview runs in full and the status says plainly that the file save
  // needs Chrome, Edge or Safari.
  const finishDegraded = useCallback(() => {
    degradedRef.current = false;
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    const a = audioRef.current;
    if (a && !a.paused) a.pause();
    setPhase("done");
    if (mayReport() && taskOpenRef.current) {
      taskOpenRef.current = false;
      trackSeen("task_complete", { preview_only: true });
    }
  }, []);

  const runDegraded = useCallback(async () => {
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
      degradedRef.current = true;
      setDegraded(true);
      recStartRef.current = Date.now();
      setRecSecs(0);
      setPhase("recording");
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      recTimerRef.current = window.setInterval(() => {
        setRecSecs(Math.floor((Date.now() - (recStartRef.current ?? Date.now())) / 1000));
      }, 500);
    } catch {
      fail("record_refused", t.toolErrorRecord);
    }
  }, [ensureGraph, fail, t.toolErrorRecord]);

  const startRecording = useCallback(async () => {
    // Mint the stable job id once per logical export job, before any attempt;
    // a retry of the same job keeps the id so settlement dedupes to one row.
    exportJobRef.current = crypto.randomUUID();
    if (!fileRef.current || !audioRef.current) {
      fail("no_file", t.toolErrorNoFile);
      fileInputRef.current?.focus();
      return;
    }
    const canvas = canvasRef.current;
    const mime = pickMime();
    if (!mime || !canvas || typeof canvas.captureStream !== "function") {
      await runDegraded();
      return;
    }
    setError(null);
    if (recFloorRef.current) {
      window.clearTimeout(recFloorRef.current);
      recFloorRef.current = null;
    }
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
      let rec: MediaRecorder;
      try {
        rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 9_000_000, audioBitsPerSecond: 192_000 });
      } catch {
        // Some builds accept captureStream but reject our options or the
        // profile itself; a bare constructor takes the browser's default.
        rec = new MediaRecorder(stream);
      }
      chunksRef.current = [];
      rec.ondataavailable = (event) => {
        if (event.data && event.data.size) chunksRef.current.push(event.data);
      };
      rec.onstop = finishRecording;
      recorderRef.current = rec;
      mimeRef.current = rec.mimeType || mime;
      recStartRef.current = Date.now();
      rec.start(1000);
      setRecSecs(0);
      setPhase("recording");
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      recTimerRef.current = window.setInterval(() => {
        setRecSecs(Math.floor((Date.now() - (recStartRef.current ?? Date.now())) / 1000));
      }, 500);
    } catch {
      await runDegraded();
    }
  }, [ensureGraph, fail, finishRecording, runDegraded, t.toolErrorNoFile]);

  // A stop press lands the video: MediaRecorder needs a little material, so
  // a stop inside the first 1.25 s waits out the rest of that floor before
  // it closes the recorder (the working state holds until the file is saved).
  const stopRecording = useCallback(() => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (recFloorRef.current) {
      window.clearTimeout(recFloorRef.current);
      recFloorRef.current = null;
    }
    const close = () => {
      recFloorRef.current = null;
      if (degradedRef.current) {
        finishDegraded();
        return;
      }
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") rec.stop();
    };
    const elapsed = Date.now() - (recStartRef.current ?? Date.now());
    if (elapsed < 1250) recFloorRef.current = window.setTimeout(close, 1250 - elapsed);
    else close();
  }, [finishDegraded]);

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
    // The song is the length of the video: when it ends during a recording,
    // the recording stops and saves on its own.
    if (recorderRef.current && recorderRef.current.state === "recording") {
      stopRecording();
      return;
    }
    if (degradedRef.current) {
      finishDegraded();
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
      if (recFloorRef.current) window.clearTimeout(recFloorRef.current);
      if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current);
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
      if (ctxRef.current) ctxRef.current.close().catch(() => { /* the page is leaving */ });
    },
    [],
  );

  // The kit's states: working while the recorder runs, success once a song
  // is loaded and decoded, result once the video exists.
  const kitState = error
    ? "error"
    : phase === "recording"
      ? "working"
      : phase === "done"
        ? "result"
        : file
          ? "success"
          : "idle";

  const status = error
    ? error.message
    : video
      ? formatMessage(t.toolStatusDone, { format: video.ext.toUpperCase(), duration: fmtTime(video.seconds), size: humanSize(video.bytes) })
      : degraded && phase === "done"
        ? t.toolStatusDegraded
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
      data-capability="visualizer-render"
      data-operation="render"
      data-shipsite-manual-tasks="true"
      data-state={kitState}
      data-error={error ? error.kind : undefined}
      data-task-reason={error ? error.kind : undefined}
      aria-label="Music visualizer tool"
    >
      <PaywallMoments>
        <div className="mvz-body">
          <div className="ss-tool-part">
            <div
              className={dragOver ? "ss-drop ss-over" : "ss-drop"}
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
                  id="mvz-file"
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.aac,.oga"
                  data-tool-input="audio-file"
                  className="ss-file-input"
                  aria-label={t.toolAudioLabel}
                  title="Choose your audio_file (MP3, WAV, M4A or FLAC)"
                  onChange={(e) => pickFile(e.target.files?.[0])}
                />
                {file ? t.toolReplace : t.toolChooseFile}
              </label>
              <div className="ss-example-row">
                <button type="button" className="ss-example" data-shipsite-example data-shipsite-sample onClick={() => void loadExample()}>
                  {t.toolExample}
                </button>
              </div>
              <p className="ss-example-credit" data-shipsite-example-credit>
                Sample:{" "}
                <a href="https://commons.wikimedia.org/wiki/File:Audionautix-com-ccby-delusion32.mp3" target="_blank" rel="noopener noreferrer">“Delusion 32”</a>
                {" "}by{" "}
                <a href="https://audionautix.com" target="_blank" rel="noopener noreferrer">Jason Shaw</a>,{" "}
                <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">CC BY 3.0</a>
              </p>
            </div>
            <div className="ss-field">
              <label className="ss-field-label" htmlFor="mvz-style">{t.toolStyleLabel}</label>
              <select
                id="mvz-style"
                name="style"
                className="ss-field"
                data-tool-input="style"
                data-input="style"
                value={styleLabel}
                onChange={(e) => setStyle(styleOptions.find((s) => s.label === e.target.value)?.key ?? "bars")}
              >
                {styleOptions.map((s) => (
                  <option key={s.key} value={s.label}>{s.label}</option>
                ))}
              </select>
            </div>
            <div className="ss-field">
              <label className="ss-field-label" htmlFor="mvz-aspect">{t.toolAspectLabel}</label>
              <select
                id="mvz-aspect"
                name="aspect-ratio"
                className="ss-field"
                data-tool-input="aspect-ratio"
                data-input="aspect-ratio"
                value={aspect}
                onChange={(e) => setAspect(e.target.value as Aspect)}
              >
                <option value="16:9">{t.toolAspect16x9}</option>
                <option value="9:16">{t.toolAspect9x16}</option>
                <option value="1:1">{t.toolAspect1x1}</option>
              </select>
            </div>
            <audio ref={audioRef} preload="metadata" aria-hidden="true" onLoadedMetadata={onMeta} onError={onAudioError} onEnded={onEnded} />
          </div>
          <div className="ss-tool-part">
            <div className="viz-canvas-wrap">
              <canvas ref={canvasRef} className="viz-canvas" role="img" aria-label={t.toolCanvasLabel} />
              <span className="viz-readout" aria-hidden="true">{dims[0]} × {dims[1]} · 30 fps</span>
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
            {phase === "recording" ? (
              <div
                className="viz-progress"
                role="progressbar"
                aria-label={t.toolProgressLabel}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={duration > 0 ? Math.min(100, Math.round((Math.min(recSecs, duration) / duration) * 100)) : undefined}
              >
                <div className="viz-progress-track" aria-hidden="true">
                  <div
                    className="viz-progress-fill"
                    style={{ width: duration > 0 ? `${Math.min(100, (Math.min(recSecs, duration) / duration) * 100)}%` : "38%" }}
                  />
                </div>
                <span className="viz-progress-line">
                  <span className="viz-rec" role="status">
                    <span className="viz-rec-dot" aria-hidden="true" />
                    <span className="viz-rec-label">{t.toolRec}</span>
                    <span className="viz-rec-secs">{fmtTime(recSecs)}</span>
                  </span>
                  {formatMessage(t.toolRecLine, { style: styleLabel })}
                </span>
              </div>
            ) : null}
            <div className="capability-actions ss-transport">
              <button
                type="button"
                className="ss-primary primary"
                data-tool-primary
                data-jtbd-action="record"
                aria-disabled={file ? undefined : true}
                onClick={() => {
                  void (phase === "recording" ? stopRecording() : startRecording());
                }}
                aria-label={phase === "recording" ? t.toolStopSaveAria : t.toolRecord}
              >
                {file ? (phase === "recording" ? t.toolStop : t.toolRecord) : t.toolNotReady}
              </button>
              <button
                type="button"
                className="ss-secondary"
                data-action="preview"
                data-jtbd-action="play"
                aria-disabled={file ? undefined : true}
                onClick={() => {
                  void togglePlay();
                }}
                aria-label={phase === "playing" ? t.toolAudioPauseLabel : t.toolAudioPlayLabel}
              >
                {phase === "playing" ? t.toolPause : t.toolPlay}
              </button>
              <p className="ss-hint">{t.toolOptNote}</p>
            </div>
            <p className={error ? "viz-status viz-error" : "viz-status"} data-tool-output aria-live="polite">
              {status}
            </p>
            {video ? (
              <div className="viz-arrive">
                <a className="ss-primary viz-download" href={video.url} download={video.name} data-shipsite-export={video.ext}>
                  {formatMessage(t.toolDownload, { format: video.ext.toUpperCase() })}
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
                limit={{ free: 10, paid: 30, unit: "export" }}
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
      </PaywallMoments>
    </section>
  );
}
