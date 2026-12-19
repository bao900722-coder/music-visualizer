#!/usr/bin/env node
// checks/verify-live.mjs — Music Visualizer's own real-use gate.
//
// Drives the deployed site the way a visitor does:
//  - Chromium desktop (1440x900): the real full-size song in, every shaping
//    control (style, format, resolution incl. the 4K limit card, seek, play
//    and pause twice), then the visitor's real job — a recording of the whole
//    song, auto-saved when the song ends — plus the explicit download link;
//    every export is opened and checked by its header bytes and its length
//    against the song's.
//  - Chromium phone (390x844, isMobile, hasTouch, no WebGPU): the same core
//    job with a bounded stop-and-save clip, every page checked for overflow
//    and its h1.
//  - WebKit (when SHIPSITE_BROWSER=webkit): the core job with the real file
//    and a bounded clip, the sample-track control, every page, the pricing
//    period toggle and checkout links, the guide's link to the tool, the
//    contact form stored for real, header nav and footer links.
//
// Env: SHIPSITE_URL, SHIPSITE_BROWSER ("chromium" | "webkit"; both when
// unset), SHIPSITE_FIXTURES (manifest), VL_RECORD_LIMIT (cap the desktop
// record in seconds — local smoke only), VL_SMOKE=1 (skip tour/contact/
// pricing — local static serve has no Worker).
import { chromium, webkit } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const BASE = (process.env.SHIPSITE_URL || "http://127.0.0.1:4173").replace(/\/$/, "");
const BROWSER = (process.env.SHIPSITE_BROWSER || "").toLowerCase();
const REAL_LIMIT = process.env.VL_RECORD_LIMIT ? Number(process.env.VL_RECORD_LIMIT) : null;
const SMOKE = process.env.VL_SMOKE === "1";
const OUT = ".cache/vl-out";

const PAGES = ["/", "/pricing/", "/how-to-make-a-music-visualizer/", "/privacy/", "/terms/", "/contact/", "/cookies/", "/refund/"];

const results = { controls: [], downloads: [], realInput: [], overflow: [], consoleErrors: [], failedRequests: [] };
let failed = false;
const check = (what, cond, detail) => {
  results.controls.push({ name: what, ok: !!cond, detail: String(detail ?? "").slice(0, 140) });
  if (!cond) failed = true;
};

// — fixture: the real song the platform pins for visualizer-export —
let fixture = path.join(process.cwd(), "public/audio/sample-delusion32.mp3");
let truthSeconds = null;
if (process.env.SHIPSITE_FIXTURES) {
  try {
    const m = JSON.parse(readFileSync(process.env.SHIPSITE_FIXTURES, "utf8"));
    const asg = (m.assignments || []).find((a) => String(a.tool || "").includes("visualizer"));
    const fx = m.fixtures && m.fixtures[asg ? asg.fixture : "song-come-up-for-air"];
    if (fx) {
      fixture = path.isAbsolute(fx.file) ? fx.file : path.join(process.cwd(), m.dir || ".cache/fixtures", fx.file);
      truthSeconds = fx.truth && Number(fx.truth.seconds) ? Number(fx.truth.seconds) : null;
    }
  } catch {
    /* keep the site's own sample */
  }
}

// An anonymous visitor's session probe answers 401 by design; a static host
// (VL_SMOKE only) has no Worker, so every /api call answers 404 there.
const EXPECTED_4XX = process.env.VL_SMOKE === "1" ? /\/api\// : /\/api\/auth\/me/;

// A save click hands a blob: URL to the browser; Chromium reports the download
// navigation it just accepted as an aborted GET /<uuid>. The site never serves
// uuid paths, so such a failure is the download itself, not a broken asset.
const UUID_PATH = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/;

function watch(page) {
  page.on("console", (msg) => {
    if (msg.type() !== "error" || /Report Only|report-only|delivered in report-only/i.test(msg.text())) return;
    // the deliberate anonymous session probe answers 4xx by design (on the
    // static smoke server every /api call does); the browser logs it anyway
    try {
      const u = new URL(msg.location()?.url || "");
      if (u.origin === new URL(BASE).origin && EXPECTED_4XX.test(u.pathname)) return;
    } catch {
      /* unparseable location stays visible */
    }
    results.consoleErrors.push(msg.text().slice(0, 160));
  });
  page.on("requestfailed", (req) => {
    try {
      const u = new URL(req.url());
      const err = req.failure()?.errorText || "";
      if (err === "net::ERR_ABORTED" && UUID_PATH.test(u.pathname)) return;
      if (u.origin === new URL(BASE).origin && !EXPECTED_4XX.test(u.pathname))
        results.failedRequests.push(`${req.method()} ${u.pathname} ${err}`.slice(0, 140));
    } catch {
      /* cross-origin */
    }
  });
  page.on("response", (res) => {
    try {
      const u = new URL(res.url());
      if (u.origin === new URL(BASE).origin && res.status() >= 400 && !EXPECTED_4XX.test(u.pathname))
        results.failedRequests.push(`HTTP ${res.status()} ${u.pathname}${u.search}`.slice(0, 140));
    } catch {
      /* cross-origin */
    }
  });
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

async function toolReady(page) {
  await page.waitForFunction(
    () => {
      const chip = document.querySelector("#tool .file-chip");
      const time = document.querySelector("#tool .viz-time");
      return !!chip && !!time && /\/\s*\d+:\d\d/.test(time.textContent || "");
    },
    { timeout: 60000 }
  );
}

async function readAudio(page) {
  return page.evaluate(() => {
    const a = document.querySelector("#tool audio");
    const t = document.querySelector("#tool .viz-time");
    return { paused: a ? a.paused : null, t: a ? a.currentTime : -1, time: t ? t.textContent : "" };
  });
}

// The song's length, from the audio element once metadata is in; the tool's
// own readout ("/ 0:56") is the fallback — decodeAudioData knows the length
// before the <audio> element's metadata arrives, so an early read gives NaN.
async function songDuration(page) {
  const el = await page
    .waitForFunction(() => {
      const a = document.querySelector("#tool audio");
      return !!a && Number.isFinite(a.duration) && a.duration > 1;
    }, { timeout: 20000 })
    .then(() => page.evaluate(() => document.querySelector("#tool audio").duration))
    .catch(() => 0);
  if (el) return el;
  return page.evaluate(() => {
    const m = (document.querySelector("#tool .viz-time")?.textContent || "").match(/\/\s*(\d+):(\d\d)/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  });
}

const canvasDims = (page) =>
  page.evaluate(() => {
    const c = document.querySelector("#tool .viz-canvas");
    return { w: c ? c.width : 0, h: c ? c.height : 0 };
  });

// Press Record; wait either for the song's own end (the recorder saves by
// itself) or, when seconds is a number, press "Stop and save" at that mark.
async function recordFor(page, seconds) {
  const primary = page.locator('#tool button[data-jtbd-action="record"]');
  const started = Date.now();
  await primary.click();
  await page.waitForSelector("#tool .viz-rec", { timeout: 20000 });
  const state = await page.locator("#tool").getAttribute("data-state");
  check("record state is working", state === "working", `data-state=${state}`);

  const s1 = (await page.locator("#tool .viz-rec-secs").textContent()) || "";
  await page.waitForTimeout(3200);
  const s2 = (await page.locator("#tool .viz-rec-secs").textContent()) || "";
  check("recording progress counts up", s1 !== s2, `${s1.trim()} → ${s2.trim()}`);

  let dl;
  if (seconds == null) {
    dl = await page.waitForEvent("download", { timeout: 360000 });
  } else {
    await page.waitForFunction((ms) => Date.now() >= ms, started + seconds * 1000, {
      timeout: (seconds + 40) * 1000,
      polling: 500,
    });
    const label = ((await primary.textContent()) || "").trim();
    if (!/stop/i.test(label)) throw new Error(`expected "Stop and save", saw "${label}"`);
    dl = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), primary.click()]).then(([d]) => d);
  }
  const elapsed = Math.round((Date.now() - started) / 1000);
  return { dl, elapsed };
}

// The take is saved: open the download, check its bytes and length, then the
// explicit "Download video" link.
async function verifyExport(page, tag, autoDl, expectSeconds) {
  mkdirSync(OUT, { recursive: true });
  const state = await page.locator("#tool").getAttribute("data-state");
  check(`${tag}: result state`, state === "result", `data-state=${state}`);
  await page.locator("#tool .viz-arrive").waitFor({ state: "visible", timeout: 20000 });

  const status = ((await page.locator("#tool .viz-status").textContent()) || "").trim();
  const m = status.match(/(\d+):(\d\d)/);
  const claimed = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  check(`${tag}: status names format, duration, size`, /Video ready/.test(status) && claimed > 0, status.slice(0, 90));
  if (expectSeconds)
    check(`${tag}: export length vs song`, Math.abs(claimed - expectSeconds) <= 10, `status ${fmt(claimed)} vs expected ${fmt(expectSeconds)}`);

  const href = await page.locator("#tool a.viz-download").getAttribute("href");
  const dur = await page.evaluate(async (blobUrl) => {
    const v = document.createElement("video");
    v.muted = true;
    return await new Promise((resolve) => {
      let done = false;
      const fin = (d) => {
        if (!done) {
          done = true;
          resolve(d);
        }
      };
      v.preload = "metadata";
      v.addEventListener(
        "loadedmetadata",
        () => {
          if (Number.isFinite(v.duration) && v.duration > 1) fin(v.duration);
          else {
            v.currentTime = 1e7;
            v.addEventListener("seeked", () => fin(v.duration));
          }
        },
        { once: true }
      );
      v.addEventListener("error", () => fin(-1), { once: true });
      v.src = blobUrl;
      setTimeout(() => fin(Number.isFinite(v.duration) ? v.duration : -1), 12000);
    });
  }, href);
  check(`${tag}: recorded video decodes`, dur > 1, `metadata duration ${Math.round(dur)}s`);
  if (expectSeconds && dur > 1)
    check(`${tag}: decoded length vs song`, Math.abs(dur - expectSeconds) <= 12, `video ${fmt(dur)} vs ${fmt(expectSeconds)}`);

  const autoFile = path.join(OUT, `${tag}-autosave.${(await autoDl.suggestedFilename()).split(".").pop()}`);
  await autoDl.saveAs(autoFile);
  const bytes = readFileSync(autoFile);
  const magic =
    bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf ? "EBML/WebM" : bytes.toString("latin1", 4, 8) === "ftyp" ? "MP4" : "unknown";
  check(`${tag}: auto-save is a real video file`, magic !== "unknown" && bytes.length > 300000, `${magic}, ${Math.round(bytes.length / 1024)} KB, ${autoDl.suggestedFilename()}`);
  results.downloads.push({ name: `${tag} auto-save export`, ok: magic !== "unknown", type: magic, bytes: bytes.length });

  const dl2 = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    page.locator("#tool a.viz-download").click(),
  ]).then(([d]) => d);
  const linkFile = path.join(OUT, `${tag}-link.${(await dl2.suggestedFilename()).split(".").pop()}`);
  await dl2.saveAs(linkFile);
  const bytes2 = readFileSync(linkFile);
  const magic2 =
    bytes2[0] === 0x1a && bytes2[1] === 0x45 && bytes2[2] === 0xdf ? "EBML/WebM" : bytes2.toString("latin1", 4, 8) === "ftyp" ? "MP4" : "unknown";
  check(`${tag}: Download video link works`, magic2 !== "unknown" && bytes2.length > 300000, `${magic2}, ${Math.round(bytes2.length / 1024)} KB`);
  results.downloads.push({ name: `${tag} download link`, ok: magic2 !== "unknown", type: magic2, bytes: bytes2.length });
  return { claimed, magic, bytes: bytes.length };
}

async function firstScreenFit(page, tag, vh) {
  const rows = await page.evaluate((h) => {
    window.scrollTo(0, 0);
    const sel = [
      "#tool .ss-drop",
      "#tool .mvz-style-group",
      '#tool button[data-jtbd-action="record"]',
      "#tool .viz-seek-row",
      "#tool .viz-canvas-wrap",
      "#tool a.viz-download",
    ];
    return sel.map((s) => {
      const el = document.querySelector(s);
      if (!el) return [s, null];
      const r = el.getBoundingClientRect();
      return [s.split(" ").pop(), { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }];
    });
  }, vh);
  const missing = rows.filter((r) => !r[1]);
  check(`${tag}: every loop part present`, missing.length === 0, missing.map((x) => x[0]).join(",") || "all present");
  const below = rows.filter((r) => r[1] && r[1].bottom > vh + 2);
  check(`${tag}: loop fits the ${vh}px first screen`, below.length === 0, below.map((b) => `${b[0]} bottom ${b[1].bottom}`).join(" · ") || "all inside");
}

// — pass 1: desktop Chromium, the real song end to end —
async function runDesktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  watch(page);
  const t0 = Date.now();
  await page.goto(`${BASE}/`, { waitUntil: "load", timeout: 60000 });

  const top = await page.locator("#tool").evaluate((el) => el.getBoundingClientRect().top);
  check("tool on the first screen at 1440x900", top < 900, `#tool top ${Math.round(top)}`);

  await page.setInputFiles("#audio_file", fixture);
  await toolReady(page);
  const dur = await songDuration(page);
  const expect = truthSeconds ?? dur;

  // shaping controls
  const nChips = await page.locator("#tool .style-chip").count();
  check("style options offered", nChips >= 3, `${nChips} chips`);
  const before = await page.locator("#tool .style-chip-on").getAttribute("data-style");
  await page.locator('#tool .style-chip[data-style="waveform"]').click();
  const after = await page.locator("#tool .style-chip-on").getAttribute("data-style");
  check("style change follows the press", after === "waveform" && after !== before, `${before} → ${after}`);

  await page.locator("#tool .ss-tool-more > summary").click();
  await page.locator("#tool #mvz-shape").selectOption("vertical");
  let dims = await canvasDims(page);
  check("format select resizes the canvas", dims.w === 1080 && dims.h === 1920, `1080p vertical → ${dims.w}x${dims.h}`);
  await page.locator("#tool #mvz-res").selectOption("720p");
  dims = await canvasDims(page);
  check("resolution select resizes the canvas", dims.w === 720 && dims.h === 1280, `720p vertical → ${dims.w}x${dims.h}`);
  await page.locator("#tool #mvz-res").selectOption("4K");
  check("4K names its plan limit", await page.locator("#tool #mvz-res-limit").isVisible().catch(() => false), "limit card by the select");
  await page.locator("#tool #mvz-shape").selectOption("landscape");
  await page.locator("#tool #mvz-res").selectOption("1080p");
  dims = await canvasDims(page);
  check("back to the default canvas", dims.w === 1920 && dims.h === 1080, `${dims.w}x${dims.h}`);
  await page.locator("#tool .ss-tool-more > summary").click();

  // seek, then play → pause
  await page.locator("#tool .viz-seek").fill("500");
  const seeked = await readAudio(page);
  check("seek bar moves the song", Math.abs(seeked.t - dur / 2) < Math.max(2, dur * 0.02), `currentTime ${seeked.t.toFixed(1)} vs half of ${fmt(dur)}`);

  const playBtn = page.locator("#tool button.ss-secondary");
  await playBtn.click();
  await page.waitForTimeout(1300);
  let st = await readAudio(page);
  const label = await playBtn.getAttribute("aria-label");
  check("play starts audio and flips its label", !st.paused && st.t > 0 && /pause/i.test(label || ""), `t=${st.t.toFixed(2)}, label=${label}`);
  const t1 = st.t;
  await page.waitForTimeout(900);
  st = await readAudio(page);
  check("audio advances while playing", st.t > t1 + 0.5, `${t1.toFixed(2)} → ${st.t.toFixed(2)}`);
  await playBtn.click();
  const st2 = await readAudio(page);
  check("pause stops it from the same control", st2.paused, `paused at ${st2.t.toFixed(2)}`);

  // the real job: record the whole song; the take auto-saves when it ends
  const { dl, elapsed } = await recordFor(page, REAL_LIMIT);
  const exp = await verifyExport(page, "desktop", dl, REAL_LIMIT ? REAL_LIMIT + 2 : expect);
  results.realInput.push({
    tool: "visualizer-export",
    fixtures: [path.basename(fixture)],
    ok: true,
    finished: true,
    seconds: Math.round((Date.now() - t0) / 1000),
    detail: `${exp.magic} ${fmt(exp.claimed)} (${REAL_LIMIT ? `stop-and-save at ${REAL_LIMIT}s` : "full song, auto-saved at its end"}), ${Math.round(exp.bytes / 1048576)} MB, record ${elapsed}s`,
  });

  await firstScreenFit(page, "desktop 1440x900", 900);
  mkdirSync(".cache/shots", { recursive: true });
  await page.screenshot({ path: ".cache/shots/desktop-after-result.jpg", type: "jpeg", quality: 70 });
  await ctx.close();
}

// — pass 2: phone Chromium, no WebGPU, the core job + every page —
async function runPhone(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  });
  await ctx.addInitScript(() => {
    delete Navigator.prototype.gpu;
  });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${BASE}/`, { waitUntil: "load", timeout: 60000 });

  const top = await page.locator("#tool").evaluate((el) => el.getBoundingClientRect().top);
  check("phone: tool on the first screen", top < 844, `#tool top ${Math.round(top)}`);

  await page.setInputFiles("#audio_file", fixture);
  await toolReady(page);
  const pb = await page.locator('#tool button[data-jtbd-action="record"]').evaluate((el) => el.getBoundingClientRect());
  check("phone: main action on screen with input loaded", pb.bottom <= 846, `button bottom ${Math.round(pb.bottom)}`);

  const clipPhone = process.env.VL_CLIP_PHONE ? Number(process.env.VL_CLIP_PHONE) : 35;
  const { dl } = await recordFor(page, clipPhone);
  await verifyExport(page, "phone", dl, clipPhone + 2);
  await ctx.close();

  // no page wider than the phone, every page with its h1
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page2 = await ctxB.newPage();
  watch(page2);
  for (const p of PAGES) {
    await page2.goto(`${BASE}${p}`, { waitUntil: "load", timeout: 60000 });
    const sw = await page2.evaluate(() => document.documentElement.scrollWidth);
    if (sw > 392) results.overflow.push(`${p} scrollWidth ${sw}`);
    const h1 = ((await page2.locator("h1").first().textContent().catch(() => "")) || "").trim();
    if (!h1) results.overflow.push(`${p} has no h1`);
  }
  check("phone: no page overflows 390 and all have h1", results.overflow.length === 0, results.overflow.join(" · ") || `8 pages clean`);
  await ctxB.close();
}

// — pass 3: WebKit — the core job, the sample control, the tour, the forms —
async function runWebkit(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${BASE}/`, { waitUntil: "load", timeout: 60000 });
  await page.setInputFiles("#audio_file", fixture);
  await toolReady(page);
  const clipWk = process.env.VL_CLIP_WEBKIT ? Number(process.env.VL_CLIP_WEBKIT) : 40;
  const { dl } = await recordFor(page, clipWk);
  await verifyExport(page, "webkit", dl, clipWk + 2);

  // the tool's own sample track stays a working control after a take
  await page.locator("#tool .ss-example").click();
  await page.waitForSelector("#tool .file-chip", { timeout: 30000 });
  await toolReady(page);
  const sampleName = (await page.locator("#tool .file-chip").textContent()) || "";
  check("sample track loads", /delusion32/i.test(sampleName), sampleName.trim().slice(0, 60));
  await ctx.close();

  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page2 = await ctx2.newPage();
  watch(page2);
  if (!SMOKE) {
    for (const p of PAGES) {
      await page2.goto(`${BASE}${p}`, { waitUntil: "load", timeout: 60000 });
      const sw = await page2.evaluate(() => document.documentElement.scrollWidth);
      if (sw > 1460) results.overflow.push(`desktop ${p} scrollWidth ${sw}`);
      const h1 = ((await page2.locator("h1").first().textContent().catch(() => "")) || "").trim();
      if (!h1) results.overflow.push(`${p} has no h1`);
    }
    check("desktop: no page overflows and all have h1", results.overflow.length === 0, results.overflow.join(" · ") || `${PAGES.length} pages clean`);

    // pricing: the period toggle swaps the sets; each paid card carries its checkout link
    await page2.goto(`${BASE}/pricing/`, { waitUntil: "load", timeout: 60000 });
    const monthlyVisible = await page2.locator('a[data-shipsite-checkout][data-product="studio"]').isVisible().catch(() => false);
    await page2.locator('fieldset.ss-plan-periods label:has(input[value="year"])').click();
    const yearlyVisible = await page2.locator('a[data-shipsite-checkout][data-product="pro-annual"]').isVisible().catch(() => false);
    check("pricing: period toggle switches the sets", monthlyVisible && yearlyVisible, `monthly studio ${monthlyVisible}, yearly pro-annual ${yearlyVisible}`);
    const links = await page2.evaluate(() =>
      Array.from(document.querySelectorAll("a[data-shipsite-checkout]")).map((e) => ({
        href: e.getAttribute("href") || "",
        product: e.getAttribute("data-product") || "",
      }))
    );
    check(
      "pricing: checkout links per paid plan",
      links.length >= 3 && links.every((l) => l.href.includes("/api/pay/checkout?plan=")),
      links.map((l) => l.product).join(", ") || "none"
    );

    // the guide hands its reader to the tool
    await page2.goto(`${BASE}/how-to-make-a-music-visualizer/`, { waitUntil: "load", timeout: 60000 });
    const guideLink = page2.locator('main a[href$="#tool"]').first();
    check("guide links to the tool", (await guideLink.count()) > 0, 'main a[href$="#tool"]');
    await guideLink.click();
    await page2.waitForURL(/#tool/, { timeout: 15000 });
    check("guide link lands on the tool", (await page2.locator("#tool").count()) === 1, page2.url());

    // the contact form really stores
    await page2.goto(`${BASE}/contact/`, { waitUntil: "load", timeout: 60000 });
    await page2.fill("#contact-email", "verify-live@example.com");
    await page2.fill("#contact-message", "Automated real-use check (verify-live.mjs) — please ignore.");
    await Promise.all([
      page2.waitForResponse((r) => r.url().includes("/api/contact"), { timeout: 30000 }),
      page2.locator("button.ss-contact-send").click(),
    ]);
    await page2.waitForFunction(() => ((document.querySelector("[data-shipsite-status]")?.textContent || "").trim().length > 0), null, { timeout: 20000 });
    const status = ((await page2.locator("[data-shipsite-status]").textContent()) || "").trim();
    check("contact form stores the message", /stored/i.test(status), status.slice(0, 70));

    // chrome: the footer reaches every page, the header the tool and pricing
    await page2.goto(`${BASE}/`, { waitUntil: "load", timeout: 60000 });
    const missingFooter = [];
    for (const p of PAGES) {
      if ((await page2.locator(`footer a[href="${p}"]`).count()) === 0) missingFooter.push(p);
    }
    check("footer reaches every page", missingFooter.length === 0, missingFooter.join(",") || "all 8 linked");
    const navTargets = await page2.evaluate(() =>
      Array.from(document.querySelectorAll("header a[href]")).map((a) => a.getAttribute("href"))
    );
    check("header nav carries the tool and pricing", navTargets.some((h) => h === "/") && navTargets.some((h) => h?.startsWith("/pricing")), navTargets.slice(0, 6).join(" "));
    check("skip link present", (await page2.locator('a[href="#main"]').count()) > 0, 'a[href="#main"] as the first focusable link');
  }
  await ctx2.close();
}

function printLine() {
  const line = {
    controls: results.controls,
    downloads: results.downloads,
    ...(results.realInput.length ? { realInput: results.realInput } : {}),
    overflow: results.overflow,
    consoleErrors: results.consoleErrors,
    failedRequests: results.failedRequests,
  };
  console.log("VERIFY_LIVE " + JSON.stringify(line));
}

(async () => {
  const browser = BROWSER === "webkit" ? await webkit.launch() : await chromium.launch();
  try {
    if (BROWSER === "webkit") {
      await runWebkit(browser);
    } else {
      await runDesktop(browser);
      await runPhone(browser);
      if (SMOKE || BROWSER === "chromium") {
        // smoke: a static serve has no tour, forms or pricing to check;
        // SHIPSITE_BROWSER=chromium: verify_live runs the webkit pass itself
      } else {
        const wb = await webkit.launch();
        try {
          await runWebkit(wb);
        } finally {
          await wb.close();
        }
      }
    }
  } catch (e) {
    failed = true;
    results.controls.push({ name: "unhandled error", ok: false, detail: String(e && e.message ? e.message : e).slice(0, 200) });
  } finally {
    await browser.close();
  }
  printLine();
  const clean =
    !failed &&
    results.overflow.length === 0 &&
    results.consoleErrors.length === 0 &&
    results.failedRequests.length === 0 &&
    results.downloads.every((d) => d.ok);
  process.exit(clean ? 0 : 1);
})();
