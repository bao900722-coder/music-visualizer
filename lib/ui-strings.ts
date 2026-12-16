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
  toolStop: "Stop",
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
  styleFrequencyBars: "Frequency bars",
  styleWaveform: "Waveform",
  styleRadialCircle: "Radial circle",
  toolIdleHint: "The amber spectrum breathes at rest — wake it with a song.",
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

  // contact form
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
