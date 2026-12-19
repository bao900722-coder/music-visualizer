// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // chrome
  skipToContent: "Skip to content",
  menu: "Menu",
  headerCta: "Make your video",

  // visualizer-studio tool
  toolChooseFile: "Choose file",
  toolReplace: "Replace",
  toolDropHint: "Drop an audio file here, or choose one from your device",
  toolAudioLabel: "Audio file",
  toolNotReady: "Choose an audio file",
  toolPlay: "Play",
  toolPause: "Pause",
  toolRecord: "Record video",
  toolStop: "Stop and save",
  toolDownload: "Download video",
  toolLoading: "Loading your track…",
  toolRecording: "Recording…",
  toolFinishing: "Finishing the video…",
  toolRec: "REC",
  toolMoreOptions: "More options",
  toolFormatLabel: "Frame",
  toolFormatLandscape: "Landscape 16:9",
  toolFormatVertical: "Vertical 9:16",
  toolFormatSquare: "Square 1:1",
  toolResolutionLabel: "Resolution",
  toolRes1080: "1080p",
  toolRes720: "720p",
  toolStyleLabel: "Visual style",
  styleBars: "Bars",
  styleWaveform: "Waveform",
  styleCircle: "Circle",
  toolIdleHint: "The spectrum breathes at rest — wake it with a song.",
  toolNoFileHint: "Choose an audio file first, then press Play.",
  toolReadyHint: "Press Play to see the style react to your song in real time.",
  toolErrorDecode: "That file could not be decoded as audio. Try an MP3, WAV, M4A or OGG file.",
  toolErrorNoFile: "Choose an audio file first — then press Play.",
  toolErrorRecord: "This browser refused the recording. Try Chrome, Edge or Safari.",
  toolStatusRecording: "Recording {seconds}s of visualizer…",
  toolStatusDone: "Video ready — {format}, {duration}, {size}.",
  toolStatusExported: "Export logged — {n} of {m} left this month.",
  toolPaidNote: "Paid plans add 4K, 60 fps and more monthly exports — see pricing.",
  toolSeekLabel: "Seek",
  toolAudioPlayLabel: "Play the visualizer",
  toolAudioPauseLabel: "Pause the visualizer",

  // pricing page
  billingMonthly: "Monthly",
  billingYearly: "Yearly",
  billingPeriodLabel: "Billing period",
  pricingClosing: "Start with the free plan",

  // contact form
  contactNameLabel: "Your name",
  contactNamePlaceholder: "So the reply knows who it is for",
  contactOptional: "optional",
  contactEmailLabel: "Your email",
  contactEmailPlaceholder: "you@example.com",
  contactMessageLabel: "Your message",
  contactMessagePlaceholder: "What happened, what you expected, and the track's rough profile if it is a result question.",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactOk: "Your message is stored — the owner reads it and replies by email.",
  contactError: "The message could not be sent. Please try again.",
  contactRateLimited: "A few messages have just gone through from this browser. Please wait a while and try again.",
  contactInvalid: "Write a message and add the email to reply to.",
  contactNetworkError: "No connection to the site's server. Try again, or check your network.",

  // visualizer tool: drop well, statuses, more options, paywall moments, closing
  toolDropTitle: "Drop a song here",
  toolDropFormats: "MP3, WAV, M4A or FLAC — decoded on your device, never uploaded.",
  toolExample: "Try the sample track",
  toolStatusEmpty: "Choose an audio file to see your song move on the canvas.",
  toolStatusReady: "Ready — {name}, {duration}. Press Play and the {style} style moves with your song.",
  toolStatusPlaying: "Playing live — {style}. Press Pause anytime, or record straight from the preview.",
  toolOptNote: "Free plan exports 1080p at 30 fps, full length, no watermark. Paid plans raise resolution and frame rate.",
  toolShapeLandscape: "16:9 — YouTube",
  toolShapeVertical: "9:16 — TikTok, Reels, Shorts",
  toolShapeSquare: "1:1 — Spotify Canvas",
  toolRes4k: "4K",
  toolCanvasLabel: "Live visualizer canvas",
  toolAriaLabel: "Music visualizer tool",
  toolSamplePrefix: "Sample:",
  offerEntryButton: "Start Pro — $3.50 for your first month",
  offerEntryTerms: "Then $7/month — 120 exports, up to 4K 60fps. New customers only.",
  offerExportTitle: "Export done — go sharper next time",
  offerExportB1: "4K exports at 60 fps",
  offerExportB2: "Every style in the library",
  offerExportB3: "Batch export up to 5 files in one pass",
  offerExportAside: "The free plan keeps working: full-length 1080p, 30 exports a month, no watermark.",
  trustRefundPre: "If an export fails, our",
  trustRefundLink: "refund policy",
  trustRefundPost: "applies — questions go to the",
  trustContactLink: "contact page",
  trustEnd: ".",
  askPre: "Did this work for you?",
  askContactLink: "Tell us via the contact page",
  limitFreeLabel: "Free",
  limitPaidLabel: "Plus",
  limit4kTitle: "4K export is part of the paid plans",
  limit4kWorkaround: "Stay on 1080p — it's free, full length and watermark-free.",
  limitQuotaTitle: "This month's 30 free exports are used up",
  limitQuotaWorkaround: "They reset next month — Plus gives 120 exports a month.",

  // page labels the site's own code writes
  tableChecked: "checked",
  tableSource: "source",
  closingLine: "Your song deserves a video that moves with it.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
