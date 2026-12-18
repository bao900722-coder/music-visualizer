#!/usr/bin/env node
// Offline checkout harness (read_plan("offline-checkout.json"): offlineOnly,
// plans: [] -> rejection tests only; the pricing mapping is asserted against the
// approved pricing contract frozen in backend/limits.mjs PLAN_PRICES).
//
// No network: global fetch is a mock provider that captures every request and
// refuses anything but the payment platform's API host. No credentials: the RSA
// webhook key pair is generated here, per run. No real payment, no hosted
// checkout, no preview or production resources touched.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { handleApi } from "../backend/api.mjs";
import { PLAN_PRICES, PLAN_LIMITS } from "../backend/limits.mjs";

// ------------------------------------------------------------------ fixtures
const schema = `
CREATE TABLE users (id TEXT PRIMARY KEY, google_sub TEXT, email TEXT, tier TEXT NOT NULL DEFAULT 'free', created_at INTEGER);
CREATE TABLE shipsite_sessions (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, user_sub TEXT, user_email TEXT, expires_at INTEGER, created_at INTEGER);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start INTEGER NOT NULL);
CREATE TABLE export_counts (visitor_key TEXT, period TEXT, used INTEGER NOT NULL, PRIMARY KEY (visitor_key, period));
CREATE TABLE orders (id TEXT PRIMARY KEY, user_id TEXT, plan TEXT, status TEXT, amount_cents INTEGER, provider TEXT, session_id TEXT, created_at INTEGER);
CREATE TABLE shipsite_events (id TEXT PRIMARY KEY, name TEXT, path TEXT, props TEXT, occurred_at TEXT, sid TEXT);
CREATE TABLE shipsite_contact_messages (id TEXT PRIMARY KEY, path TEXT, payload TEXT, created_at TEXT);
`;
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(schema);
const db = {
  prepare(sql) {
    return {
      bind(...args) {
        const stmt = sqlite.prepare(sql);
        return {
          run: () => { const info = stmt.run(...args); return { success: true, meta: { changes: info.changes } }; },
          first: async () => stmt.get(...args) ?? null,
          all: async () => ({ results: stmt.all(...args) }),
        };
      },
      run: (...args) => { const info = sqlite.prepare(sql).run(...args); return { success: true, meta: { changes: info.changes } }; },
      first: async (...args) => sqlite.prepare(sql).get(...args) ?? null,
      all: async (...args) => ({ results: sqlite.prepare(sql).all(...args) }),
    };
  },
};

// Mock provider: capture every request, answer create-session offline, refuse
// any other host outright (the harness must stay offline).
const captured = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input?.url ?? input));
  if (url.origin !== "https://api.waffo.ai") throw new Error(`offline harness: unexpected network request to ${url.origin}`);
  captured.push({ path: url.pathname, body: JSON.parse(init?.body ?? "{}") });
  return new Response(
    JSON.stringify({ data: { sessionId: `cs_off_${captured.length}`, checkoutUrl: `https://checkout.example.invalid/store/offline/checkout/cs_off_${captured.length}` } }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
};

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const signWebhook = (raw) => {
  const t = Math.floor(Date.now() / 1000);
  const signer = createSign("RSA-SHA256");
  signer.update(`${t}.${raw}`);
  return `t=${t},v1=${signer.sign(privateKey, "hex")}`;
};
const sha256Hex = (s) => createHash("sha256").update(s).digest("hex");

const env = {
  DB: db,
  SHIPSITE_ENVIRONMENT: "preview",
  SHIPSITE_PROJECT_ID: "prj_offline_fixture",
  WAFFO_STORE_ID: "STO_offline_fixture",
  PAYMENT_MERCHANT_ID: "merch_offline_fixture",
  PAYMENT_TEST_PRIVATE_KEY: privateKey,
  WAFFO_WEBHOOK_TEST_PUBLIC_KEY: publicKey,
  WAFFO_PRODUCTS: JSON.stringify({
    "release-pass": "PROD_release_off", plus: "PROD_plus_off", "plus-annual": "PROD_plus_y_off",
    pro: "PROD_pro_off", "pro-annual": "PROD_pro_y_off",
  }),
};
const ORIGIN = "https://preview.example.test";

async function call(path, { method = "GET", cookies = {}, headers = {}, body } = {}) {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  const req = new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return handleApi(req, env);
}
const row = async (sql, ...args) => env.DB.prepare(sql).bind(...args).first();
// Sign in a user the way the Google callback leaves the database (its token
// endpoint is off-limits offline, so the callback's own DB effect is the fixture).
async function signIn({ sub, email, tier = "free", existingEmail = null }) {
  const id = `u_${sha256Hex(email).slice(0, 16)}`;
  if (existingEmail) {
    await env.DB.prepare("UPDATE users SET google_sub = ? WHERE email = ?").bind(sub, existingEmail).run();
  } else {
    await env.DB.prepare("INSERT INTO users (id, google_sub, email, tier, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET google_sub = excluded.google_sub")
      .bind(id, sub, email, tier, Date.now()).run();
  }
  const token = `tok_${sha256Hex(email + sub).slice(0, 24)}`;
  await env.DB.prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(`s_${sha256Hex(token).slice(0, 8)}`, sha256Hex(token), sub, email, new Date(Date.now() + 86_400_000).toISOString(), Date.now()).run();
  return token;
}
const webhook = async (event, { sign = true } = {}) => {
  const raw = JSON.stringify(event);
  const res = await call("/api/pay/webhook", {
    method: "POST",
    headers: sign ? { "X-Waffo-Signature": signWebhook(raw) } : {},
    body: event,
  });
  return res;
};

// ------------------------------------------------------------------ checks
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const contractRaw = (() => { try { return JSON.parse(readFileSync(".shipsite/plan/offline-checkout.json", "utf8")); } catch { return null; } })();
check("contract: offline only", contractRaw?.offlineOnly === true, JSON.stringify(contractRaw));
const contractPlans = Array.isArray(contractRaw?.plans) ? contractRaw.plans : [];
check("contract: empty plans -> rejection tests only", contractPlans.length === 0, `${contractPlans.length} plans in contract`);

const TIERS = ["release-pass", "plus", "plus-annual", "pro", "pro-annual"];

// 1. Rejection: unknown plan.
let res = await call("/api/pay/checkout?plan=pro-max-9000");
check("reject unknown plan", res.status === 400 && (await res.json()).error === "plan_not_found");
res = await call("/api/pay/checkout?plan=free");
check("reject free (no checkout for free tier)", res.status === 400);

// 2. Rejection: missing price. (Mutate the contract object, then put it back.)
const savedPlus = PLAN_PRICES.plus;
delete PLAN_PRICES.plus;
const capturesBefore = captured.length;
res = await call("/api/pay/checkout?plan=plus", { cookies: { mvz_visitor: "v_missing" } });
check("reject missing price (no checkout on unset price)", res.status === 503 && (await res.json()).error === "price_not_configured");
check("missing price never reaches the provider", captured.length === capturesBefore);
PLAN_PRICES.plus = savedPlus;

// 3. Exact mapping: each tier's checkout persists the contract amount and
// charges the tier's own store product; wrong period = wrong amount = rejected.
const orders = {};
for (const tier of TIERS) {
  const before = captured.length;
  res = await call(`/api/pay/checkout?plan=${tier}`, { cookies: { mvz_visitor: `v_${tier}` } });
  const order = await row("SELECT id, user_id, plan, status, amount_cents, session_id FROM orders WHERE user_id = ?", `guest:v_${tier}`);
  orders[tier] = order;
  const expectedCents = Math.round(PLAN_PRICES[tier] * 100);
  const req = captured[captured.length - 1];
  check(
    `mapping ${tier}: 302 hosted page, contract amount ${expectedCents}c persisted pending, provider charged product ${tier}`,
    res.status === 302
      && order?.status === "pending"
      && order?.amount_cents === expectedCents
      && res.headers.get("Location")?.startsWith("https://checkout.example.invalid/")
      && captured.length === before + 1
      && req.body.productId === JSON.parse(env.WAFFO_PRODUCTS)[tier]
      && req.body.currency === "USD"
      && req.body.metadata?.order_id === order?.id
      && req.body.metadata?.shipsite_tier_id === tier,
    `status=${res.status} amount=${order?.amount_cents} productId=${req?.body?.productId}`,
  );
}
check("wrong interval: annual order is not the monthly amount", orders["plus-annual"]?.amount_cents === 9000 && orders["plus-annual"]?.amount_cents !== orders.plus?.amount_cents);

// 4. Guest sale: signature-verified webhook grants by email; guest order is
// rebound server-side; duplicate delivery is idempotent.
const GUEST_EMAIL = "guest.buyer@example.com";
res = await webhook({
  type: "checkout.succeeded",
  data: { order_id: "prov_ord_1", session_id: orders["release-pass"].session_id, amount_cents: 500, email: GUEST_EMAIL },
  metadata: { shipsite_tier_id: "release-pass", order_id: orders["release-pass"].id },
});
let after = await row("SELECT status, user_id FROM orders WHERE id = ?", orders["release-pass"].id);
let u = await row("SELECT tier FROM users WHERE email = ?", GUEST_EMAIL);
check("webhook grants paid guest by email, order rebound to the paying email", res.status === 200 && after?.status === "paid" && after?.user_id === GUEST_EMAIL && u?.tier === "release-pass");
await webhook({
  type: "checkout.succeeded",
  data: { order_id: "prov_ord_1", session_id: orders["release-pass"].session_id, amount_cents: 500, email: GUEST_EMAIL },
  metadata: { shipsite_tier_id: "release-pass", order_id: orders["release-pass"].id },
});
const dup = await row("SELECT count(*) AS n FROM users WHERE email = ?", GUEST_EMAIL);
check("duplicate webhook is idempotent (one account, tier unchanged)", dup?.n === 1 && (await row("SELECT tier FROM users WHERE email = ?", GUEST_EMAIL))?.tier === "release-pass");

// 5. Rejection: wrong period amount. A paid event whose settled amount differs
// from the approved amount the order was opened with stays ungranted.
res = await webhook({
  type: "checkout.succeeded",
  data: { order_id: "prov_ord_2", session_id: orders.plus.session_id, amount_cents: 1900, email: "mismatch@example.com" },
  metadata: { shipsite_tier_id: "plus", order_id: orders.plus.id },
});
after = await row("SELECT status FROM orders WHERE id = ?", orders.plus.id);
check("reject wrong amount (monthly price offered on an order opened at a different amount)", res.status === 200 && after?.status === "pending" && !(await row("SELECT 1 AS x FROM users WHERE email = ?", "mismatch@example.com")));

// 6. Unsigned webhook is refused; grants nothing.
res = await webhook({
  type: "checkout.succeeded",
  data: { order_id: "prov_ord_3", session_id: orders.pro.session_id, amount_cents: 1900, email: "forge@example.com" },
  metadata: { shipsite_tier_id: "pro", order_id: orders.pro.id },
}, { sign: false });
check("reject unsigned webhook (400, nothing granted)", res.status === 400 && orders.pro.status === "pending" && !(await row("SELECT 1 AS x FROM users WHERE email = ?", "forge@example.com")));

// 7. The return URL never grants: order stays pending, no account appears.
res = await call(`/api/pay/return?order=${orders.pro.id}&status=success&tier=pro`);
after = await row("SELECT status FROM orders WHERE id = ?", orders.pro.id);
check("return URL grants nothing (order still pending)", res.status === 200 && after?.status === "pending" && !(await row("SELECT tier FROM users WHERE email IS ?", null)) && orders.pro.status === "pending");

// 8. Restore on another device: same Google account, brand-new visitor cookie
// (fresh device), session proves identity; the email-bound guest order matches.
const token = await signIn({ sub: "sub_other_device", email: GUEST_EMAIL, existingEmail: GUEST_EMAIL });
// The paid webhook already set the account's tier; reset it so the check
// exercises the restore grant itself (a fresh device that never got the tier).
await env.DB.prepare("UPDATE users SET tier = 'free' WHERE email = ?").bind(GUEST_EMAIL).run();
res = await call("/api/pay/restore", { cookies: { shipsite_session: token, mvz_visitor: "brand_new_device" } });
const body = await res.json();
check("restore on another device returns the same entitlement", res.status === 200 && body.restored === true && body.tier === "release-pass");
check("restore persisted the tier on the account", (await row("SELECT tier FROM users WHERE email = ?", GUEST_EMAIL))?.tier === "release-pass");

// 9. Restore guards: no session, and a signed-in account with no paid order.
res = await call("/api/pay/restore");
check("restore without a session requires sign-in (403)", res.status === 403);
const otherToken = await signIn({ sub: "sub_never_paid", email: "never.paid@example.com" });
res = await call("/api/pay/restore", { cookies: { shipsite_session: otherToken } });
check("signed-in account with no paid order is not granted", res.status === 200 && (await res.json()).restored === false);

// 10. The harness itself stayed offline and captured only the provider's host.
check("mock provider captured only api.waffo.ai create-session calls", captured.every((c) => c.path === "/v1/actions/checkout/create-session"));

globalThis.fetch = realFetch;
if (failures) {
  console.error(`offline-checkout: ${failures} check(s) failed`);
  process.exit(1);
}
console.log("offline-checkout: all checks passed (offline, fixtures only, no real payment)");
