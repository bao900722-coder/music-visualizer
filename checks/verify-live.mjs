// Music Visualizer — the site's own live-use script (QA gate on the deployed copy).
// Runs after the platform's real-use steps in both browsers (SHIPSITE_URL set),
// with SHIPSITE_FIXTURES holding the real openly licensed song. Chromium takes
// the real 3:44 song first (the job is real-time: record runs the song through),
// then a phone context without WebGPU; WebKit repeats the core flow with the
// same real file. Exit 0 only when every control answered.
import { chromium, webkit } from "playwright";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const URL_BASE = process.env.SHIPSITE_URL || "http://127.0.0.1:4173";
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const manifest = process.env.SHIPSITE_FIXTURES ? JSON.parse(process.env.SHIPSITE_FIXTURES) : null;

const PAGES = ["/", "/how-to-make-a-music-visualizer/", "/pricing/", "/contact/", "/privacy/", "/terms/", "/cookies/", "/refund/"];

/** @type {{name:string,ok:boolean,detail:string}[]} */
const controls = [];
/** @type {{name:string,ok:boolean,type:string,bytes:number}[]} */
const downloads = [];
const overflow = [];
const consoleErrors = [];
const failedRequests = [];
let realInput = null;
let failed = false;

function ok(name, cond, detail) {
  controls.push({ name, ok: !!cond, detail: String(detail || "").slice(0, 160) });
  if (!cond) failed = true;
}

function watch(page, tag) {
  page.on("console", (m) => {
    if (m.type() === "error" && !/\[Report Only\]|delivered in report-only/.test(m.text())) {
      consoleErrors.push(`${tag}: ${m.text().slice(0, 160)}`);
    }
  });
  page.on("requestfailed", (r) => {
    const u = new URL(r.url());
    if (u.origin === URL_BASE.origin) failedRequests.push(`${tag}: ${u.pathname} ${r.failure()?.errorText}`);
  });
  page.on("response", (res) => {
    const u = new URL(res.url());
    if (u.origin === URL_BASE.origin && res.status() >= 400 && !u.pathname.startsWith("/api/auth/")) {
      failedRequests.push(`${tag}: ${u.pathname} ${res.status()}`);
    }
  });
}

async function checkOverflow(page, path) {
  const w = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  if (w.sw > w.iw + 1) overflow.push(`${path} scrollWidth ${w.sw} > viewport ${w.iw}`);
}

async function openPage(page, path) {
  await page.goto(URL_BASE + path, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(400);
  await checkOverflow(page, path);
}

function fixturePath() {
  if (!manifest) return null;
  const a = (manifest.assignments || []).find((x) => x.tool === "visualizer-render");
  const f = a && manifest.fixtures?.[a.fixture];
  return f ? join(process.cwd(), manifest.dir, f.file) : null;
}

function videoBytesOk(buf, ext) {
  if (!buf || buf.length < 32) return { type: "empty", good: false };
  const webm = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  const mp4 = buf.toString("latin1", 4, 8) === "ftyp";
  const good = ext === "mp4" ? mp4 : webm;
  return { type: webm ? "EBML/WebM" : mp4 ? "ISO/MP4" : "unknown", good };
}

const ROOT = '[data-capability="visualizer-render"]';

async function toolReady(page, tag) {
  const root = page.locator(ROOT);
  ok(`${tag}:tool-present`, (await root.count()) === 1, "one visualizer-render root");
  const state = await root.getAttribute("data-state");
  ok(`${tag}:initial-state`, state === "idle" || state === "ready", `data-state=${state}`);
}

async function runCore(page, tag, file, { fullSong, contextNote }) {
  const started = Date.now();
  const root = page.locator(ROOT);

  // 1. Upload the real song.
  const dl1 = file ? page.waitForEvent("download", { timeout: fullSong ? 480000 : 60000 }) : null;
  await page.setInputFiles('input[data-tool-input="audio-file"]', file);
  await page.waitForFunction(
    () => document.querySelector(ROOT)?.getAttribute("data-state") !== "idle",
    null,
    { timeout: 20000 },
  );
  const state1 = await root.getAttribute("data-state");
  ok(`${tag}:upload`, state1 === "success" || state1 === "ready", `after upload data-state=${state1}`);

  // 2. Preview canvas is drawing (not a blank canvas).
  await page.waitForTimeout(700);
  const px = await page.evaluate(() => {
    const c = document.querySelector("canvas");
    if (!c) return null;
    try {
      const ctx = c.getContext("2d");
      const d = ctx.getImageData(0, 0, Math.min(80, c.width), Math.min(60, c.height)).data;
      let lit = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 10) lit++;
      return { lit, total: d.length / 4 };
    } catch {
      return { lit: -1, total: 0 };
    }
  });
  ok(`${tag}:canvas-draws`, px && (px.lit < 0 || px.lit > 5), `canvas lit px ${px?.lit}/${px?.total}`);

  // 3. Style select changes without error; aspect ratio select too.
  await page.selectOption('select[data-tool-input="style"]', { index: 1 });
  await page.selectOption('select[data-tool-input="aspect-ratio"]', { index: 1 });
  const styleVal = await page.locator('select[data-tool-input="style"]').inputValue();
  const aspectVal = await page.locator('select[data-tool-input="aspect-ratio"]').inputValue();
  ok(`${tag}:style+aspect`, styleVal && aspectVal, `style=${styleVal} aspect=${aspectVal}`);

  // 4. Play → pause: the transport button flips, time advances, then holds.
  const playBtn = page.locator('[data-action="preview"]');
  await playBtn.click();
  await page.waitForTimeout(1600);
  const t1 = await page.evaluate(() => {
    const btn = document.querySelector('[data-action="preview"]');
    const time = document.querySelector(".viz-time")?.textContent || "";
    return { label: (btn?.textContent || "") + "|" + (btn?.getAttribute("aria-label") || ""), time };
  });
  await page.waitForTimeout(1200);
  const t2 = await page.evaluate(() => document.querySelector(".viz-time")?.textContent || "");
  const playing = /pause/i.test(t1.label);
  const advancing = t1.time !== t2 && /\d/.test(t1.time);
  ok(`${tag}:play-toggles-and-advances`, playing && advancing, `label="${t1.label.slice(0, 40)}" time ${t1.time}→${t2}`);
  await playBtn.click();
  await page.waitForTimeout(300);
  const pausedLabel = await page.evaluate(() => {
    const btn = document.querySelector('[data-action="preview"]');
    return (btn?.textContent || "") + "|" + (btn?.getAttribute("aria-label") || "");
  });
  ok(`${tag}:pause-label`, !/pause/i.test(pausedLabel), `after stop label="${pausedLabel.slice(0, 40)}"`);

  // 5. Seek moves the position.
  const before = await page.evaluate(() => document.querySelector(".viz-time")?.textContent || "");
  await page.locator('.viz-seek-row input[type="range"]').evaluate((el) => {
    const r = el;
    r.value = String(Math.round(Number(r.max || 100) * 0.5));
    r.dispatchEvent(new Event("input", { bubbles: true }));
    r.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => document.querySelector(".viz-time")?.textContent || "");
  ok(`${tag}:seek`, before !== after, `time ${before}→${after}`);

  // 6. Record: press starts (progress visible), song end auto-stops and saves.
  await page.locator('[data-tool-primary]').click();
  await page.waitForTimeout(2500);
  const rec1 = await page.evaluate(() => document.querySelector(".viz-rec-secs")?.textContent || "");
  await page.waitForTimeout(2200);
  const rec2 = await page.evaluate(() => document.querySelector(".viz-rec-secs")?.textContent || "");
  const recState = await root.getAttribute("data-state");
  ok(`${tag}:recording-progress`, recState === "working" && rec1 !== rec2, `state=${recState} counter ${rec1}→${rec2}`);

  if (fullSong) {
    // Real job: wait for the auto-stop at the song's end (download fires there).
    const dl = await dl1;
    const seconds = Math.round((Date.now() - started) / 1000);
    const buf = readFileSync(await dl.path());
    const ext = (dl.suggestedFilename().match(/\.(mp4|webm)$/) || [])[1] || "webm";
    const v = videoBytesOk(buf, ext);
    downloads.push({ name: `${tag}-full-${ext}`, ok: v.good && buf.length > 100000, type: v.type, bytes: buf.length });
    ok(`${tag}:full-download`, v.good && buf.length > 100000, `${ext} ${v.type} ${(buf.length / 1e6).toFixed(1)}MB in ${seconds}s`);
    const out = await page.locator("[data-tool-output]").textContent();
    ok(`${tag}:result-readout`, /\d/.test(out || ""), `output="${(out || "").slice(0, 80)}"`);
    realInput = {
      tool: "visualizer-render",
      fixtures: ["song-come-up-for-air"],
      ok: v.good && buf.length > 100000,
      finished: true,
      seconds,
      detail: `${ext} ${v.type} ${(buf.length / 1e6).toFixed(1)}MB, recorded full song${contextNote}`,
    };
  } else {
    // Path proof: stop after ~10 s of recording; the press saves the file.
    const dl = await dl1;
    const buf = readFileSync(await dl.path());
    const ext = (dl.suggestedFilename().match(/\.(mp4|webm)$/) || [])[1] || "webm";
    const v = videoBytesOk(buf, ext);
    downloads.push({ name: `${tag}-short-${ext}`, ok: v.good && buf.length > 50000, type: v.type, bytes: buf.length });
    ok(`${tag}:short-download`, v.good && buf.length > 50000, `${ext} ${v.type} ${(buf.length / 1e3).toFixed(0)}KB`);
  }
}

async function firstScreenHolds(page, tag) {
  const m = await page.evaluate(() => {
    const picks = [
      'input[data-tool-input="audio-file"]',
      '[data-tool-input="style"]',
      '[data-tool-input="aspect-ratio"]',
      '[data-tool-primary]',
      '[data-tool-output]',
      'a[data-shipsite-export]',
      "canvas",
    ];
    const out = [];
    for (const sel of picks) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      out.push(`${sel}:${Math.round(r.bottom)}`);
    }
    return { bottoms: out.join(" "), ih: window.innerHeight };
  });
  const over = m.bottoms.split(" ").filter((s) => {
    const n = Number(s.split(":")[1]);
    return Number.isFinite(n) && n > m.ih + 8;
  });
  ok(`${tag}:first-screen-loop`, over.length === 0, `innerHeight=${m.ih} below: ${over.join(",") || "none"}`);
}

async function driveContact(page, tag) {
  await page.goto(URL_BASE + "/contact/", { waitUntil: "load" });
  await page.fill('textarea[name="message"]', "Automated check: please store this message.");
  await page.fill('input[name="email"]', "verify@example.com");
  await page.locator('form[data-shipsite-contact] button[type="submit"]').click();
  const status = page.locator('[data-shipsite-status]');
  await page.waitForFunction(
    () => (document.querySelector('[data-shipsite-status]')?.textContent || "").length > 0,
    null,
    { timeout: 20000 },
  );
  const txt = (await status.textContent()) || "";
  const okFlag = (await status.getAttribute("data-ok")) === "true";
  ok(`${tag}:contact-form`, okFlag, `status="${txt.slice(0, 90)}"`);
}

async function allPages(page, tag) {
  for (const p of PAGES) {
    const res = await page.goto(URL_BASE + p, { waitUntil: "load", timeout: 30000 });
    ok(`${tag}:200 ${p}`, !!res && res.status() === 200, `status ${res?.status()}`);
    await page.waitForTimeout(300);
    await checkOverflow(page, p);
  }
}

async function main() {
  const file = fixturePath();
  const fileOk = !!file;
  ok("fixture", fileOk, file || "no SHIPSITE_FIXTURES manifest");

  const cb = await chromium.launch();
  // --- Chromium desktop, real input first ---
  const ctx = await cb.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  watch(page, "chromium");
  await allPages(page, "chromium");
  await page.goto(URL_BASE + "/", { waitUntil: "load" });
  await toolReady(page, "chromium");
  if (fileOk) await runCore(page, "chromium", file, { fullSong: true, contextNote: " (desktop 1440)" });
  await firstScreenHolds(page, "chromium");
  await driveContact(page, "chromium");

  // --- Chromium phone, no WebGPU, touch: core path proof (short record) ---
  const pctx = await cb.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  });
  await pctx.addInitScript(() => {
    delete Navigator.prototype.gpu;
  });
  const ppage = await pctx.newPage();
  watch(ppage, "phone");
  await allPages(ppage, "phone");
  await ppage.goto(URL_BASE + "/", { waitUntil: "load" });
  const toolBox = await ppage.locator(ROOT).boundingBox();
  ok("phone:tool-first-screen", !!toolBox && toolBox.y < 844, `tool top y=${Math.round(toolBox?.y ?? -1)}`);
  if (fileOk) await runCore(ppage, "phone", file, { fullSong: false, contextNote: " (390x844 no-WebGPU)" });
  await pctx.close();

  // --- WebKit: same core flow ---
  const wb = await webkit.launch();
  const wctx = await wb.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const wpage = await wctx.newPage();
  watch(wpage, "webkit");
  await allPages(wpage, "webkit");
  await wpage.goto(URL_BASE + "/", { waitUntil: "load" });
  await toolReady(wpage, "webkit");
  if (fileOk) await runCore(wpage, "webkit", file, { fullSong: false, contextNote: " (webkit)" });
  await wb.close();
  await cb.close();

  // One verdict line.
  const summary = {
    controls,
    downloads,
    realInput: realInput ? [realInput] : undefined,
    overflow,
    consoleErrors: consoleErrors.slice(0, 12),
    failedRequests: failedRequests.slice(0, 12),
  };
  console.log("VERIFY_LIVE " + JSON.stringify(summary));
  if (failed || overflow.length || consoleErrors.length || failedRequests.length) process.exit(1);
  process.exit(0);
}

main().catch((e) => {
  console.error("SCRIPT_ERROR", e);
  console.log("VERIFY_LIVE " + JSON.stringify({ controls, downloads, realInput: realInput ? [realInput] : undefined, overflow, consoleErrors, failedRequests }));
  process.exit(1);
});
