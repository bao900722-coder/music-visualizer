// The site's own API routes, served by worker.mjs before the static assets.
// Backend contract: read_plan("backend-contract.md"). Sales are enabled
// (lib/site-config.json publicSalesAllowed=true): sign-in and checkout switch
// themselves on when the owner adds the keys (GOOGLE_CLIENT_ID /
// GOOGLE_CLIENT_SECRET; PAYMENT_MERCHANT_ID / PAYMENT_PRIVATE_KEY on production,
// PAYMENT_TEST_* on preview).
import { createVerify, createHash, createSign } from "node:crypto";
import { verifyWebhook } from "@waffo/pancake-ts";
import { PLAN_LIMITS, PLAN_PRICES, INTRO_OFFER, tierAllowance, periodNow, nextPeriodStart, upgradeHint } from "./limits.mjs";
import { settleTrialTask } from "./trial-task.mjs";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const SESSION_COOKIE = "shipsite_session";
const SESSION_HINT_COOKIE = "shipsite_session_hint";
const VISITOR_COOKIE = "mvz_visitor";
const STATE_COOKIE = "mvz_oauth_state";
const EXPORTS_PER_MINUTE = 60;
const CONTACTS_PER_HOUR = 5;

const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });

/** A browser navigation (Accept text/html or a Sec-Fetch-Mode of navigate) gets redirects, scripts get JSON. */
function wantsHtml(request) {
  const mode = request.headers.get("Sec-Fetch-Mode") || "";
  if (mode === "navigate") return true;
  const accept = request.headers.get("Accept") || "";
  return accept.includes("text/html") && !accept.includes("application/json");
}

function cookieValue(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1));
  }
  return "";
}

function isSecure(request) {
  return (new URL(request.url).protocol === "https:" || request.headers.get("X-Forwarded-Proto") === "https");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes = 16) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A stable per-visitor key for the export counter and contact rate limit: the visitor
 * cookie when present, else a hash of address + agent (never stored raw). */
async function visitorKey(request) {
  const cookie = cookieValue(request, VISITOR_COOKIE);
  if (cookie) return { key: cookie, setCookie: null };
  const address = request.headers.get("CF-Connecting-IP") || "0.0.0.0";
  return { key: `ip:${await sha256Hex(address + "|" + (request.headers.get("User-Agent") || ""))}`, setCookie: null };
}

function visitorCookie(request) {
  return `${VISITOR_COOKIE}=${randomHex(8)}; Max-Age=31536000; Path=/; HttpOnly;${isSecure(request) ? " Secure;" : ""} SameSite=Lax`;
}

function isCrawler(request) {
  return /bot|crawl|spider|slurp|headlesschrome|lighthouse|curl\/|wget|python-requests|libwww/i.test(request.headers.get("User-Agent") || "");
}

/** Fixed-window limiter in D1 (rate_limits): one row per scope+bucket. */
async function rateLimit(db, scope, limit, windowMs) {
  const bucket = Math.floor(Date.now() / windowMs);
  const key = `${scope}:${bucket}`;
  const row = await db.prepare("SELECT count FROM rate_limits WHERE key = ?").bind(key).first();
  if (row && row.count >= limit) return false;
  await db.prepare("INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1").bind(key, Date.now()).run();
  return true;
}

/** The signed-in user from the session cookie (shipsite_session, SHA-256-hashed at rest),
 * or null. Sessions table columns follow owner-accounts.md's preview sign-in mechanism. */
async function currentUser(env, request) {
  if (!env.DB) return null;
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare("SELECT user_sub, user_email FROM shipsite_sessions WHERE token_hash = ? AND expires_at > ?").bind(await sha256Hex(token), new Date().toISOString()).first();
  if (!row) return null;
  const user = await env.DB.prepare("SELECT id, email, tier, google_sub FROM users WHERE google_sub = ?").bind(row.user_sub).first();
  return user || { id: null, email: row.user_email, tier: "free" };
}

async function usedThisPeriod(env, key, period) {
  const row = await env.DB.prepare("SELECT used FROM export_counts WHERE visitor_key = ? AND period = ?").bind(key, period).first();
  return row ? row.used : 0;
}

// ---------------------------------------------------------------- auth

function handleAuthConfig(env) {
  return json({ sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), provider: "google" });
}

async function handleGoogleStart(request, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    const back = new URL("/", request.url);
    back.searchParams.set("sign_in", "google_auth_not_configured");
    if (wantsHtml(request)) return Response.redirect(back.toString(), 302);
    return json({ error: "google_auth_not_configured" }, 409);
  }
  const url = new URL(request.url);
  const origin = url.origin;
  const state = randomHex(16);
  // Where the visitor goes after signing in (e.g. the checkout they were on their
  // way to). Only same-site paths, so the cookie can never send them elsewhere.
  const nextParam = url.searchParams.get("next") || url.searchParams.get("returnTo") || "";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/";
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${origin}/api/auth/google/callback`);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("prompt", "select_account");
  return new Response(null, {
    status: 302,
    headers: { Location: authorize.toString(), "Set-Cookie": `${STATE_COOKIE}=${state}|${encodeURIComponent(next)}; Max-Age=600; Path=/; HttpOnly;${isSecure(request) ? " Secure;" : ""} SameSite=Lax` },
  });
}

function oauthFailure(request) {
  const back = new URL("/", request.url);
  back.searchParams.set("sign_in", "oauth_failed");
  if (wantsHtml(request)) return Response.redirect(back.toString(), 302);
  return json({ error: "oauth_failed" }, 400);
}

async function handleGoogleCallback(request, env) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const stateCookie = cookieValue(request, STATE_COOKIE);
  const pipe = stateCookie.indexOf("|");
  const cookieState = pipe >= 0 ? stateCookie.slice(0, pipe) : stateCookie;
  if (!code || !env.DB || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return oauthFailure(request);
  if (url.searchParams.get("state") !== cookieState) return oauthFailure(request);
  const rawNext = pipe >= 0 ? decodeURIComponent(stateCookie.slice(pipe + 1)) : "/";
  const nextPath = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) return oauthFailure(request);
    const tokens = await tokenRes.json();
    if (!tokens.id_token) return oauthFailure(request);
    const payload = JSON.parse(atob(tokens.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    const sub = String(payload.sub || "");
    const email = String(payload.email || "");
    if (!sub || !email) return oauthFailure(request);
    // A guest who paid by email before ever signing in already has an email-keyed
    // account row (created by the paid webhook) carrying the tier they bought.
    // Adopt that row — attach this Google identity to it — instead of inserting a
    // second, free row that would shadow the paid entitlement.
    const prior = await env.DB.prepare("SELECT id FROM users WHERE email = ? AND google_sub IS NULL LIMIT 1").bind(email).first();
    if (prior) {
      await env.DB.prepare("UPDATE users SET google_sub = ? WHERE id = ?").bind(sub, prior.id).run();
    } else {
      await env.DB.prepare("INSERT INTO users (id, google_sub, email, tier, created_at) VALUES (?, ?, ?, 'free', ?) ON CONFLICT(id) DO UPDATE SET email = excluded.email").bind(`g_${sub}`, sub, email, Date.now()).run();
    }
    const token = randomHex(16);
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(randomHex(8), await sha256Hex(token), sub, email, expires, Date.now()).run();
    return new Response(null, {
      status: 302,
      headers: { Location: `${url.origin}${nextPath}`, "Set-Cookie": [`${SESSION_COOKIE}=${token}; Max-Age=2592000; Path=/; HttpOnly;${isSecure(request) ? " Secure;" : ""} SameSite=Lax`, `${SESSION_HINT_COOKIE}=1; Max-Age=2592000; Path=/;${isSecure(request) ? " Secure;" : ""} SameSite=Lax`] },
    });
  } catch {
    return oauthFailure(request);
  }
}

async function handleAuthMe(request, env) {
  const user = await currentUser(env, request);
  if (!user) return json({ signedIn: false, signed_in: false }, 401, { "Cache-Control": "no-store, private" });
  // Signed-in shape AccountArea reads: signedIn, user, plan, subscription.
  // The readable hint cookie is refreshed here too, so a session that lost
  // its hint (e.g. signed in before it existed) self-heals on this call.
  return json(
    { signedIn: true, signed_in: true, email: user.email ?? null, tier: user.tier || "free", plan: user.tier || "free", subscription: (user.tier || "free") !== "free", user: { email: user.email ?? null, name: user.name ?? null, picture: user.picture ?? null } },
    200,
    { "Cache-Control": "no-store, private", "Set-Cookie": `${SESSION_HINT_COOKIE}=1; Max-Age=2592000; Path=/;${isSecure(request) ? " Secure;" : ""} SameSite=Lax` }
  );
}

async function handleLogout(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (token && env.DB) {
    try { await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run(); } catch { /* best effort */ }
  }
  return json({ ok: true }, 200, { "Set-Cookie": [`${SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly;${isSecure(request) ? " Secure;" : ""} SameSite=Lax`, `${SESSION_HINT_COOKIE}=; Max-Age=0; Path=/;${isSecure(request) ? " Secure;" : ""} SameSite=Lax`] });
}

// ---------------------------------------------------------------- pay

async function handlePayPlan(request, env) {
  const { key } = await visitorKey(request);
  const user = await currentUser(env, request);
  const tier = user?.tier || "free";
  const period = periodNow();
  let used = 0;
  if (env.DB) { try { used = await usedThisPeriod(env, key, period); } catch { used = 0; } }
  const allowance = tierAllowance(tier);
  const plans = Object.fromEntries(Object.entries(PLAN_LIMITS).map(([t, limits]) => [t, { price_usd: PLAN_PRICES[t], ...limits }]));
  return json({
    paid: tier !== "free",
    plan: tier,
    tier,
    monthly_exports: allowance,
    exports_used: used,
    exports_remaining: Math.max(0, allowance - used),
    period_reset: nextPeriodStart(),
    limits: PLAN_LIMITS[tier],
    used: { exports: used },
    plans,
  });
}

function hasPaymentKeys(env) {
  // The environment decides, never which keys happen to be present: production
  // charges with the live PAYMENT_* keys, the preview with PAYMENT_TEST_* (falling
  // back to the live key would let a preview create real, live checkout sessions).
  // The merchant id is one for both modes on Waffo; the private key fixes the mode.
  const live = env.SHIPSITE_ENVIRONMENT === "production";
  const merchant = env.PAYMENT_MERCHANT_ID || env.PAYMENT_TEST_MERCHANT_ID;
  return live ? Boolean(merchant && env.PAYMENT_PRIVATE_KEY) : Boolean(merchant && env.PAYMENT_TEST_PRIVATE_KEY);
}

// Product ids the backend checkout charges with, set per environment by the Waffo
// setup step (backend/setup-waffo.mjs): {"release_pass":"PROD_...","plus":"...","pro":"..."}.
function waffoProducts(env) {
  if (!env.WAFFO_PRODUCTS) return {};
  try {
    const parsed = JSON.parse(env.WAFFO_PRODUCTS);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([k, v]) => typeof v === "string" && v));
  } catch {
    return {};
  }
}

// The contract tier ids checkout accepts (read_plan("pricing.md") §3): creator,
// creator-annual, studio, studio-annual, release-pass. Free needs no checkout.
// The old plus/pro ids sell nothing in the contract now, so they are refused.
const CHECKOUT_TIERS = {
  "release-pass": "release-pass",
  "creator": "creator",
  "creator-annual": "creator-annual",
  "studio": "studio",
  "studio-annual": "studio-annual",
  "release_pass": "release-pass",
};

// The keys the checkout charges with, chosen by the environment this Worker runs in
// (never by which keys it happens to find): production charges real buyers with the
// live PAYMENT_* keys, the preview takes test payments with PAYMENT_TEST_*.
function waffoKeys(env) {
  const live = env.SHIPSITE_ENVIRONMENT === "production";
  return {
    merchant: live ? env.PAYMENT_MERCHANT_ID : env.PAYMENT_TEST_MERCHANT_ID || env.PAYMENT_MERCHANT_ID,
    key: (live ? env.PAYMENT_PRIVATE_KEY : env.PAYMENT_TEST_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  };
}

// Waffo's merchant signature over `POST\n<path>\n<timestamp>\n<sha256(body, base64)>`.
async function waffoSign(env, path, timestamp, bodyStr) {
  const { key } = waffoKeys(env);
  const bodyHash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bodyStr)))));
  const canonical = `POST\n${path}\n${timestamp}\n${bodyHash}`;
  const der = Uint8Array.from(atob(key.replace(/-----[A-Z ]*-----|\s+/g, "")), (c) => c.charCodeAt(0));
  const pk = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pk, new TextEncoder().encode(canonical)))));
}

// Opens Waffo's hosted checkout session for the tier's own store product. The site's
// project, tier and buyer ride in the metadata so the webhook can grant entitlement.
async function waffoCreateSession(env, tier, user, origin, orderId = null) {
  const { merchant } = waffoKeys(env);
  const productId = waffoProducts(env)[tier];
  const path = "/v1/actions/checkout/create-session";
  // Waffo's create-session contract: productId and currency are required;
  // buyerEmail, successUrl and metadata are documented and metadata rides through
  // to the webhook. There is no productType field — the product's own kind decides.
  // The intro offer (contract intro_offer): Creator's first month at $1 for new
  // customers. The checkout prefills the promotion code Waffo generated for this
  // environment's coupon (WAFFO_COUPON_CODE_CREATOR — Waffo assigns its own code,
  // not the requested one; see backend/setup-waffo.mjs), and Waffo checks the
  // code's per-customer limit of 1 when the order is placed. The code is sent
  // only when this environment's coupon id and code are bound in wrangler.toml,
  // so an unconfigured deployment never offers a stale discount; if the code
  // attempt is rejected, the next attempt opens a full-price session.
  const promo = tier === INTRO_OFFER.tier && env.WAFFO_COUPON_CREATOR && env.WAFFO_COUPON_CODE_CREATOR ? String(env.WAFFO_COUPON_CODE_CREATOR) : null;
  const base = { productId, currency: "USD" };
  const withBuyer = {
    ...base,
    buyerEmail: user?.email || undefined,
    successUrl: orderId
      ? `${new URL("/api/pay/return", origin).toString()}?order=${encodeURIComponent(orderId)}`
      : new URL("/api/pay/return", origin).toString(),
    metadata: { shipsite_project_id: env.SHIPSITE_PROJECT_ID || "", shipsite_tier_id: tier, plan: tier, user_sub: user?.google_sub || user?.sub || null, email: user?.email || null, order_id: orderId || null },
  };
  const attempts = promo
    ? [{ ...withBuyer, promotionCode: promo, metadata: { ...withBuyer.metadata, shipsite_intro: "1" } }, withBuyer, base]
    : [withBuyer, base];
  let lastErr = "";
  for (const bodyObj of attempts) {
    const body = JSON.stringify(bodyObj);
    const timestamp = String(Math.floor(Date.now() / 1000));
    let res;
    try {
      res = await fetch(`https://api.waffo.ai${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Merchant-Id": merchant, "X-Timestamp": timestamp, "X-Signature": await waffoSign(env, path, timestamp, body) },
        body,
      });
    } catch (err) { lastErr = err && err.message; continue; }
    const data = await res.json().catch(() => null);
    if (res.ok && data) {
      // Waffo's documented response shape: { data: { sessionId, checkoutUrl, ... } }
      const checkoutUrl = data?.data?.checkoutUrl || data?.data?.session?.checkoutUrl || data?.session?.checkoutUrl || data?.checkoutUrl || data?.session?.checkout_url || null;
      const sessionId = data?.data?.sessionId || data?.data?.session?.id || data?.session?.id || data?.id || data?.data?.session?.sessionId || data?.session?.session_id || null;
      if (checkoutUrl) return { checkoutUrl, sessionId: sessionId ? String(sessionId) : null, promoApplied: Boolean(bodyObj.promotionCode) };
      lastErr = `no checkoutUrl in response: ${JSON.stringify(data).slice(0, 300)}`;
    } else {
      const message = data?.errors?.[0]?.message || JSON.stringify(data).slice(0, 300);
      lastErr = `waffo ${res.status}: ${message}`;
    }
  }
  throw new Error(lastErr || "waffo session failed");
}

// Conversion step 8 (recovery, consent-gated): the opt-in shown on the
// checkout-failed and payment-returned notice pages. Unchecked by default;
// stored only for a signed-in buyer with a verified email on the account.
function remindConsentForm(orderId) {
  return `<form method="post" action="/api/pay/remind-consent" style="margin-top:1.25rem;padding:1rem;border:1px solid #cbd5cf;border-radius:8px">
<input type="hidden" name="order_id" value="${escapeHtml(orderId)}">
<label style="display:flex;gap:.5rem;align-items:flex-start"><input type="checkbox" name="consent" value="1"> <span>Forgot to pay before finishing this purchase? We can send you one payment reminder email — sent only once.</span></label>
<button type="submit" style="margin-top:.75rem;background:#0b5d3b;color:#fff;border:0;border-radius:6px;padding:.5rem 1rem">Save my choice</button>
</form>`;
}

function noticePage(title, bodyHtml, backHref, backLabel) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} — Music Visualizer</title><style>body{font-family:system-ui,sans-serif;line-height:1.6;max-width:36rem;margin:0 auto;padding:2rem 1.25rem;color:#17211c;background:#f6f8f7}h1{font-size:1.5rem;line-height:1.3}a{color:#0b5d3b}</style></head><body><h1>${title}</h1>${bodyHtml}<p><a href="${backHref}">${backLabel}</a></p></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
  );
}

// A checkout that could not start tells the buyer why, in plain words, instead of
// bouncing silently back to the pricing page. Distinguish Waffo's explicit live-payment
// refusal from unrelated failures without suggesting that retrying will resolve it.
function checkoutFailedPage(origin, tier, error, orderId, canRemind) {
  // Conversion step 7: the store gate's own refusal is shown for what it is —
  // the site's store approval is pending on the payment provider's side, not a
  // problem with the buyer's payment method. Never a fabricated "approved /
  // 审批中" message, never an unspecified failure.
  const body = /not approved for production payments/i.test(error)
    ? "<p>The payment page could not open because this site's store is still awaiting approval for live payments on Waffo's side — the approval is pending with the payment provider, not with your account or card. No payment was taken and you were not charged. Nothing to fix on your end: once Waffo approves the store, checkout opens normally. If you would like, tell us through the <a href=\"/contact/\">contact form</a> and we will email you when payment is live.</p>"
    : "<p>We could not open the payment page just now. This is usually momentary — please try again. If it keeps failing, contact us and we will look into it.</p>";
  const extra = orderId && canRemind ? remindConsentForm(orderId, "/pricing/") : "";
  return noticePage("Checkout could not start", body + extra, `/pricing/?checkout=failed&plan=${encodeURIComponent(tier)}`, "Back to pricing");
}

async function handleCheckout(request, env) {
  const url = new URL(request.url);
  const nav = wantsHtml(request);
  const tier = CHECKOUT_TIERS[(url.searchParams.get("plan") || "").toLowerCase()];
  if (!tier) {
    if (nav) return noticePage("That plan is not available", "<p>The plan this link pointed to does not exist. Pick one of the plans on the pricing page.</p>", "/pricing/", "Back to pricing");
    return json({ error: "plan_not_found" }, 400);
  }
  // Guest checkout: a signed-out buyer goes straight to the provider's hosted
  // checkout, which collects the buyer's email. The entitlement is attached after
  // successful payment (webhook, by email), never before it — signing in first is
  // never required. Signed-in buyers keep their existing flow: the checkout
  // metadata carries their account, and the webhook grants it the same way.
  const user = await currentUser(env, request);
  const products = waffoProducts(env);
  if (!hasPaymentKeys(env) || !products[tier]) {
    // Payments are not ready yet: say so in plain words, never a silent bounce.
    if (nav) return noticePage("Checkout could not start", "<p>We could not open the payment page just now. This is usually momentary — please try again. If it keeps failing, <a href=\"/contact/\">contact us</a> and we will look into it.</p>", "/pricing/", "Back to pricing");
    return json({ error: "payment_not_connected" }, 503);
  }
  // Persist the opaque order bound to the buyer — or, for a guest purchase, the
  // buyer's visitor session — before the redirect, with the approved amount and
  // currency this tier charges (payments contract: never redirect unpersisted).
  const orderId = `ord_${randomHex(8)}`;
  const { key: guestKey } = await visitorKey(request);
  const priceUsd = PLAN_PRICES[tier];
  if (priceUsd == null) {
    // No approved price for this tier in the pricing contract: never open a
    // checkout whose amount is unset (offline contract reject: missing_price).
    if (nav) return noticePage("Payments are not connected yet", "<p>Payment for this plan is still being set up. The prices on the pricing page are already final — please check back soon.</p>", "/pricing/", "Back to pricing");
    return json({ error: "price_not_configured" }, 503);
  }
  const amountCents = Math.round(Number(priceUsd) * 100);
  if (env.DB) {
    await env.DB.prepare("INSERT INTO orders (id, user_id, plan, status, amount_cents, provider, session_id, created_at) VALUES (?, ?, ?, 'pending', ?, 'waffo', NULL, ?)")
      .bind(orderId, user ? String(user.id ?? user.email ?? "user") : `guest:${guestKey}`, tier, amountCents, Date.now()).run();
  }
  let session = null;
  let lastError = "";
  try {
    session = await waffoCreateSession(env, tier, user, url.origin, orderId);
  } catch (err) {
    lastError = (err && err.message) || "";
    console.error("waffo_checkout_error", lastError);
  }
  if (!session?.checkoutUrl) {
    if (env.DB) await env.DB.prepare("UPDATE orders SET status = 'failed' WHERE id = ?").bind(orderId).run();
    // Conversion step 7: every checkout open attempt is recorded server-side,
    // failures included, with the provider's own error detail. Read-only book-
    // keeping — nothing is sent to the buyer from here.
    await logServerEvent(env, "checkout_failed", "/api/pay/checkout", {
      order_id: orderId, plan_id: tier, provider: "waffo",
      error: lastError || "unknown",
      store_gate: /not approved for production payments/i.test(lastError),
      guest: !user,
    });
    // Consent opt-in only for a signed-in buyer with a verified email on the
    // account — a guest order has no verified identity, so it can never be
    // reminded (owner rule: never contact on unverified evidence).
    if (nav) return checkoutFailedPage(url.origin, tier, lastError, orderId, Boolean(user && user.email));
    return json({ error: "checkout_failed", detail: lastError || undefined }, 502);
  }
  if (env.DB) {
    if (session.sessionId) {
      await env.DB.prepare("UPDATE orders SET session_id = ? WHERE id = ?").bind(String(session.sessionId), orderId).run();
    }
    if (session.promoApplied && tier === INTRO_OFFER.tier) {
      // The intro offer opened: the buyer pays the intro price for the first
      // period, so the persisted order's approved amount is the intro price.
      // The webhook grants only when the settled amount matches this row.
      await env.DB.prepare("UPDATE orders SET amount_cents = ? WHERE id = ?")
        .bind(Math.round(Number(INTRO_OFFER.price_usd) * 100), orderId).run();
    }
    // checkout_started is a server-only event (owner-accounts.md), written here
    // only once the provider accepted the session — never for a failed start.
    try {
      await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, NULL)")
        .bind(`evs_${randomHex(8)}`, "checkout_started", "/api/pay/checkout", JSON.stringify({ plan_id: tier, offer_id: session.promoApplied ? "intro-first-month" : null, order_id: orderId, provider: "waffo", guest: !user }), new Date().toISOString()).run();
    } catch (err) {
      console.error("checkout_started_event_failed", err && err.message);
    }
  }
  return Response.redirect(session.checkoutUrl, 302);
}

async function handlePortal(request, env) {
  const url = new URL(request.url);
  const nav = wantsHtml(request);
  const user = await currentUser(env, request);
  if (!user) {
    // Conversion step 7: a sign-in-gated money path is recorded server-side so
    // the funnel between buy click and payment page is auditable.
    await logServerEvent(env, "sign_in_required", "/api/pay/portal", { next: "/api/pay/portal", nav });
    if (nav) return Response.redirect(`${url.origin}/api/auth/google/start?next=${encodeURIComponent("/api/pay/portal")}`, 302);
    return json({ error: "sign_in_required", sign_in_url: `/api/auth/google/start?next=${encodeURIComponent("/api/pay/portal")}` }, 403);
  }
  const tier = user.tier || "free";
  if (tier === "free") {
    // Nothing to manage yet: the pricing page is where a plan is chosen.
    if (nav) return Response.redirect(`${url.origin}/pricing/`, 302);
    return json({ tier, manage_url: "/pricing/" });
  }
  // Waffo has no customer-portal API, so this page says in plain words what the
  // buyer's subscription is and exactly how to cancel or change it.
  const price = PLAN_PRICES[tier] ?? null;
  const period = tier.endsWith("-annual") ? "per year" : tier === "release-pass" ? "one-time" : "per month";
  const body = `<p>You are signed in as <strong>${escapeHtml(user.email || user.sub || "your account")}</strong>.</p>
<p>Your plan: <strong>${escapeHtml(tier)}</strong>${price ? ` — $${price} ${period}` : ""}.</p>
<p>To cancel or change your subscription, send us a message through the <a href="/contact/">contact form</a> (or reply to your payment receipt email) and say which plan to cancel. We cancel it with the payment platform within one business day and you keep access until the end of the period you paid for. A one-time Release Pass needs no cancelling — its exports never expire.</p>`;
  return noticePage("Manage your plan", body, "/pricing/", "Back to pricing");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function handlePayStatus(env) {
  const bound = hasPaymentKeys(env);
  return json({
    keysBound: bound,
    mode: bound ? (env.SHIPSITE_ENVIRONMENT === "production" ? "live" : "test") : null,
    project: env.SHIPSITE_PROJECT_ID || null,
    store: env.WAFFO_STORE_ID || null,
    products: waffoProducts(env),
  });
}

async function handlePayReturn(request, env) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get("order");
  if (!orderId) return Response.redirect(`${url.origin}/`, 302);
  if (!env.DB) {
    return noticePage("Almost there", "<p>Your payment is being confirmed. Give it a minute and reload the visualizer — your plan turns on as soon as the confirmation lands.</p>", "/", "Back to the visualizer");
  }
  const order = await env.DB.prepare("SELECT id, plan, status, user_id, remind_consent, remind_sent_at FROM orders WHERE id = ?").bind(orderId).first();
  if (!order) return json({ error: "order_not_found" }, 404);
  if (wantsHtml(request)) {
    const paid = order.status === "paid";
    let extra = "";
    if (!paid) {
      const user = await currentUser(env, request);
      if (user && user.email && order.user_id && (String(order.user_id) === String(user.id ?? user.email) || String(order.user_id) === String(user.email))) {
        extra = remindConsentForm(orderId, "/");
      }
    }
    return noticePage(
      paid ? "You're all set" : "Payment processing",
      paid
        ? `<p>Your ${escapeHtml(order.plan)} plan is active. Export with everything unlocked now.</p>`
        : `<p>We are confirming your payment — this usually takes a minute. Reload in a moment and your ${escapeHtml(order.plan)} plan turns on by itself.</p>` + extra,
      "/",
      "Back to the visualizer",
    );
  }
  return json({ order_status: order.status, tier: order.plan, redirect: "/" });
}

// Restore: a buyer who paid as a guest (entitlement granted by the
// signature-verified webhook to the email the hosted checkout collected) signs in
// later — on any device — and claims that paid tier here. Matching is by the
// verified session identity only: the Google subject and account email the sign-in
// proved. Nothing is ever granted from a return-URL parameter.
async function handleRestore(request, env) {
  const url = new URL(request.url);
  const nav = wantsHtml(request);
  const user = await currentUser(env, request);
  if (!user) {
    const next = encodeURIComponent("/api/pay/restore");
    // Conversion step 7: a sign-in-gated money path is recorded server-side.
    await logServerEvent(env, "sign_in_required", "/api/pay/restore", { next: "/api/pay/restore", nav });
    if (nav) return Response.redirect(`${url.origin}/api/auth/google/start?next=${next}`, 302);
    return json({ error: "sign_in_required", sign_in_url: `/api/auth/google/start?next=${next}` }, 403);
  }
  if (!env.DB) {
    if (nav) return noticePage("Almost there", "<p>We could not reach the order store just now. Please try again in a moment.</p>", "/pricing/", "Back to pricing");
    return json({ error: "database_unavailable" }, 503);
  }
  let order = null;
  for (const id of [user.google_sub, user.email].filter(Boolean)) {
    order = await env.DB.prepare("SELECT id, plan, status FROM orders WHERE status = 'paid' AND user_id = ? ORDER BY created_at DESC LIMIT 1").bind(String(id)).first();
    if (order) break;
  }
  const tier = user.tier || "free";
  if (!order) {
    if (nav) return noticePage("No purchase found", `<p>No completed purchase is attached to ${escapeHtml(user.email || "this account")} yet. If you paid as a guest with a different Google account, sign in with that account and try again.</p>`, "/pricing/", "Back to pricing");
    return json({ restored: false, tier, reason: "no_paid_order" });
  }
  if (tier === order.plan) {
    if (nav) return noticePage("Already active", `<p>Your ${escapeHtml(order.plan)} plan is already active on this account — nothing to restore.</p>`, "/pricing/", "Back to pricing");
    return json({ restored: false, tier, reason: "already_active" });
  }
  await env.DB.prepare("UPDATE users SET tier = ? WHERE id = ?").bind(order.plan, user.id).run();
  if (nav) return noticePage("Purchase restored", `<p>Your <strong>${escapeHtml(order.plan)}</strong> plan is active again on this account. Export with everything unlocked.</p>`, "/", "Back to the visualizer");
  return json({ restored: true, tier: order.plan });
}

async function verifyWaffo(request, env, rawBody) {
  try {
    const header = request.headers.get("X-Waffo-Signature") || "";
    const match = /t=(\d+),v1=([0-9a-f]+)/i.exec(header);
    if (!match) return false;
    // Waffo signs webhooks with an RSA key pair; the platform's SDK (@waffo/pancake-ts)
    // carries both keys built in. Until sales go live the Worker verifies with the
    // replay-test override envs when present, and refuses everything it cannot verify.
    const pem = env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY || env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY;
    // No override env: verify against the production and test keys the platform's
    // SDK (@waffo/pancake-ts) carries built in — this is how live deliveries are
    // verified in production.
    if (!pem) return Boolean(verifyWebhook(rawBody, header));
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${match[1]}.${rawBody}`);
    return verifier.verify(pem, match[2], "hex");
  } catch {
    return false;
  }
}

async function handleWebhook(request, env) {
  const raw = await request.text();
  if (!(await verifyWaffo(request, env, raw))) return json({ error: "invalid_signature" }, 400);
  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: "invalid_signature" }, 400); }
  if (!env.DB) return json({ error: "database_unavailable" }, 503);
  const type = String(event.type || event.event || "");
  const data = event.data || event;
  const orderId = data.order_id || event.order_id || null;
  // The canonical tier id is the one this site put in the checkout metadata;
  // the provider's own plan/tier field is only a fallback.
  const plan = event.metadata?.shipsite_tier_id || data.plan || data.tier || event.metadata?.plan || null;
  const userSub = data.user_sub || data.google_sub || event.metadata?.user_sub || null;
  const email = data.email || data.buyerEmail || data.buyer_email || event.metadata?.email || null;
  // Hoisted: the refund branch below keys the order row by the provider's session
  // id too, so it must be in scope for every event type.
  const sessionRef = data.session_id ? String(data.session_id) : null;
  if (/succeeded|completed|paid/i.test(type)) {
    const amountCents = Math.round(Number(data.amount_cents ?? (Number(data.amount_usd || 0) * 100)));
    // Prefer the order this Worker persisted before the redirect (metadata.order_id):
    // that exact row is marked paid and its settled amount is checked against the
    // approved amount it was opened with — a mismatched amount stays ungranted.
    // Sessions opened before this field existed still land below, keyed by the
    // provider's own order id, as before.
    const metadataOrderId = event.metadata?.order_id || null;
    let ourOrder = null;
    if (metadataOrderId) {
      ourOrder = await env.DB.prepare("SELECT id, plan, amount_cents, status FROM orders WHERE id = ?").bind(String(metadataOrderId)).first();
    }
    if (ourOrder && ourOrder.status === "pending") {
      if (Number.isFinite(amountCents) && amountCents > 0 && ourOrder.amount_cents !== amountCents) {
        console.error("webhook_amount_mismatch", ourOrder.id, ourOrder.amount_cents, amountCents);
        return json({ ok: false, error: "amount_mismatch" }, 200);
      }
      await env.DB.prepare("UPDATE orders SET status = 'paid', session_id = COALESCE(?, session_id) WHERE id = ?").bind(sessionRef, ourOrder.id).run();
    } else if (orderId) {
      const known = ourOrder || (await env.DB.prepare("SELECT id FROM orders WHERE id = ?").bind(String(orderId)).first());
      if (known) {
        await env.DB.prepare("UPDATE orders SET status = 'paid', session_id = COALESCE(?, session_id) WHERE id = ?").bind(sessionRef, known.id).run();
      } else {
        await env.DB.prepare("INSERT INTO orders (id, user_id, plan, status, amount_cents, provider, session_id, created_at) VALUES (?, ?, ?, 'paid', ?, 'waffo', ?, ?) ON CONFLICT(id) DO UPDATE SET status = 'paid'").bind(String(orderId), userSub, plan, amountCents, sessionRef, Date.now()).run();
      }
    }
    // Entitlement attaches only now, after payment: by account when the buyer had
    // one, otherwise by the email the provider collected at checkout. A paying
    // email with no account yet gets an email-keyed account carrying the tier, so
    // the receipt lookup works by email and a later sign-in with that same email
    // lands on the paid plan (see handleGoogleCallback).
    let granted = false;
    // Only a contract tier grants entitlement: an unknown or free plan in the
    // metadata marks the order paid but grants nothing.
    const grantTier = plan && PLAN_LIMITS[plan] && plan !== "free" ? plan : null;
    if (grantTier && userSub) {
      const res = await env.DB.prepare("UPDATE users SET tier = ? WHERE google_sub = ?").bind(grantTier, userSub).run();
      granted = (res.meta?.changes || 0) > 0;
    }
    if (grantTier && !granted && email) {
      const res = await env.DB.prepare("UPDATE users SET tier = ? WHERE email = ?").bind(grantTier, email).run();
      granted = (res.meta?.changes || 0) > 0;
      if (!granted) {
        const emailId = `u_${(await sha256Hex(email)).slice(0, 16)}`;
        await env.DB.prepare("INSERT INTO users (id, google_sub, email, tier, created_at) VALUES (?, NULL, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET tier = excluded.tier").bind(emailId, email, grantTier, Date.now()).run();
      }
    }
    // A guest order is keyed only by the visitor session (guest:<visitorKey>). Now
    // that this signature-verified event names the paying email, bind the paid order
    // to it server-side, so /api/pay/restore can match a later sign-in on any
    // device. Only this webhook writes the binding — never the return URL.
    if (email) {
      const paidId = String(metadataOrderId || orderId || "");
      await env.DB.prepare("UPDATE orders SET user_id = ? WHERE (user_id IS NULL OR user_id LIKE 'guest:%') AND (id = ? OR session_id = ?)").bind(String(email), paidId, sessionRef || "").run();
    }
  } else if (/refund|cancel|expire/i.test(type)) {
    if (userSub) await env.DB.prepare("UPDATE users SET tier = 'free' WHERE google_sub = ?").bind(userSub).run();
    else if (email) await env.DB.prepare("UPDATE users SET tier = 'free' WHERE email = ?").bind(email).run();
    if (orderId || sessionRef) await env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ? OR session_id = ?").bind(String(orderId || ""), sessionRef || String(orderId || "")).run();
  }
  return json({ ok: true });
}

// ---------------------------------------------------------------- exports + contact

async function handleExports(request, env) {
  if (!env.DB) return json({ error: "database_unavailable" }, 503);
  const { key } = await visitorKey(request);
  const fresh = !cookieValue(request, VISITOR_COOKIE);
  const allowed = await rateLimit(env.DB, `exp:${key}`, EXPORTS_PER_MINUTE, 60_000);
  const headers = fresh ? { "Set-Cookie": visitorCookie(request) } : {};
  if (!allowed) return json({ error: "rate_limited" }, 429, headers);
  // The completion report's own stable job id (the client sends the id it minted
  // when the recording job started): trial_task settlement is one row per
  // logical job, deduplicated by it. No id → no invented settlement row.
  let stableJobId = null;
  try {
    const body = await request.json();
    const jid = body && typeof body.job_id === "string" ? body.job_id : "";
    if (jid.length >= 8 && jid.length <= 128) stableJobId = jid;
  } catch { /* body was optional */ }
  const period = periodNow();
  await env.DB.prepare("INSERT INTO export_counts (visitor_key, period, used) VALUES (?, ?, 1) ON CONFLICT(visitor_key, period) DO UPDATE SET used = used + 1").bind(key, period).run();
  const used = await usedThisPeriod(env, key, period);
  const user = await currentUser(env, request);
  const tier = user?.tier || "free";
  const allowance = tierAllowance(tier);
  // Server-only trial_task settlement: measured from the actual entitlement this
  // report reserved (signed-in tier incl. packs on the users row). Browsers are
  // refused for this name at /api/events, so only the Worker writes it.
  if (stableJobId) {
    await settleTrialTask(env, {
      stableJobId,
      access: tier !== "free" ? "paid" : "free",
      outcome: "ok",
      costMicros: 0,
      allowance,
      hit: used === allowance ? 1 : 0,
      coveredFrom: null,
      path: "/api/exports",
    });
  }
  const remaining = Math.max(0, allowance - used);
  return json(
    {
      exports_used: used,
      exports_remaining: remaining,
      tier,
      monthly_exports: allowance,
      period_reset: nextPeriodStart(),
      upgrade_hint: remaining === 0 ? upgradeHint(tier) : null,
    },
    200,
    headers,
  );
}

const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;

/** The Worker's own purchase and checkout rows (owner-accounts.md, "Events"):
 * only the Worker's code writes them straight into shipsite_events with an
 * "evs_" id, so the browser's event route refuses these names with a 400. */
const SERVER_EVENT_NAMES = new Set([
  "purchase", "refund", "paid_task", "checkout_started", "checkout_completed",
  "checkout_failed", "sign_in_required", "trial_task",
]);

/** Best-effort server-side event row (owner-accounts.md, "Events"): the same D1
 * table the kit writes, with the Worker's own "evs_" id. Never throws — a full
 * or missing database must not break the response it measures. Conversion check
 * step 7: every checkout open attempt is visible server-side, including the
 * ones that never reach the payment page. */
async function logServerEvent(env, name, path, props) {
  if (!env.DB) return;
  try {
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, NULL)")
      .bind(`evs_${randomHex(8)}`, name, path, JSON.stringify(props || {}), new Date().toISOString()).run();
  } catch (err) {
    console.error("server_event_failed", name, err && err.message);
  }
}
const EVENTS_PER_HOUR = 240;

function eventAck() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

async function handleEvents(request, env) {
  if (request.method === "GET" || !env.DB) return eventAck();
  const { key } = await visitorKey(request);
  const fresh = !cookieValue(request, VISITOR_COOKIE);
  const headers = fresh ? { "Set-Cookie": visitorCookie(request) } : {};
  const allowed = await rateLimit(env.DB, `events:${key}`, EVENTS_PER_HOUR, 3600_000);
  if (!allowed) return json({ error: "rate_limited" }, 429, headers);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_event" }, 400, headers); }
  const name = typeof body?.name === "string" ? body.name : "";
  if (SERVER_EVENT_NAMES.has(name)) return json({ error: "server_event_only" }, 400, headers);
  if (!EVENT_NAME.test(name)) return json({ error: "invalid_event" }, 400, headers);
  const path = typeof body?.path === "string" && body.path.length <= 512 ? body.path : "/";
  const sid = typeof body?.sid === "string" && body.sid.length <= 64 ? body.sid : "";
  let props = body?.props;
  if (!props || typeof props !== "object" || Array.isArray(props)) props = {};
  let propsJson;
  try { propsJson = JSON.stringify(props).slice(0, 2000); } catch { propsJson = "{}"; }
  const id = `evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  try {
    await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(id, name, path, propsJson, new Date().toISOString(), sid).run();
  } catch (err) {
    console.error("event_store_failed", name, err && err.message);
  }
  return eventAck();
}

async function handleContact(request, env) {
  if (!env.DB) return json({ error: "database_unavailable" }, 503);
  const { key } = await visitorKey(request);
  const fresh = !cookieValue(request, VISITOR_COOKIE);
  const allowed = await rateLimit(env.DB, `contact:${key}`, CONTACTS_PER_HOUR, 3600_000);
  const headers = fresh ? { "Set-Cookie": visitorCookie(request) } : {};
  if (!allowed) return json({ error: "rate_limited" }, 429, headers);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_message" }, 400, headers); }
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 200) : "";
  if (!message || message.length > 10_000) return json({ error: "invalid_message" }, 400, headers);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "invalid_email" }, 400, headers);
  // Studio inbox contract (owner-accounts.md): id "msg_" + 16 lowercase hex, the page
  // the message was sent from, payload JSON, created_at an ISO time.
  const page = typeof body?.path === "string" && body.path.startsWith("/") && body.path.length <= 512 ? body.path : "/contact/";
  const id = "msg_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  const payload = JSON.stringify({ name, email, message });
  await env.DB.prepare(
    "INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?, ?, ?, ?)",
  ).bind(id, page, payload, new Date().toISOString()).run();
  return json({ ok: true, stored: true }, 200, headers);
}

// Conversion step 8 (recovery audit): a read-only check that splits expired
// unpaid checkouts older than 24h into two buckets so "6 buy clicks, 0 real
// orders" is answerable. Read-only and mute: no email, no contact — reminders
// are never sent without explicit buyer consent.
async function handleAbandoned(request, env) {
  if (!env.DB) return json({ error: "database_unavailable" }, 503);
  // orders.created_at is an epoch-ms integer (0001_init), so the cutoff is one too.
  const cutoff = Date.now() - 24 * 3600_000;
  let rows;
  try {
    rows = await env.DB.prepare(
      "SELECT id, plan, amount_cents, status, session_id, user_id, remind_consent, remind_sent_at, created_at FROM orders WHERE status IN ('pending','failed') AND created_at < ? ORDER BY created_at ASC LIMIT 200",
    ).bind(cutoff).all();
  } catch (err) {
    console.error("abandoned_query_failed", err && err.message);
    return json({ error: "query_failed" }, 500);
  }
  // store_gate flags from checkout_failed events: a provider/store failure means
  // the buyer never reached a payment page — blocked, not abandoning.
  const storeGate = new Set();
  try {
    const ev = await env.DB.prepare(
      "SELECT props FROM shipsite_events WHERE name = 'checkout_failed' ORDER BY occurred_at DESC LIMIT 500",
    ).all();
    for (const row of ev?.results || []) {
      try {
        const p = JSON.parse(row.props);
        if (p && p.order_id && (p.store_gate || /not approved|store.*gate|prodEnabled/i.test(String(p.detail || p.error || "")))) storeGate.add(String(p.order_id));
      } catch {}
    }
  } catch {}
  const abandoned = [];
  const provider_failed = [];
  const reminder_eligible = [];
  for (const r of rows?.results || []) {
    // Masked: an audit must not leak buyer emails. Guest orders carry the
    // opaque visitor key, which is never a contact channel either.
    const guest = !r.user_id || r.user_id.startsWith("guest:");
    const entry = {
      id: r.id,
      plan: r.plan,
      amount_cents: r.amount_cents,
      status: r.status,
      // Never a raw email: identity is shown only as "signed-in (email on file)".
      buyer: guest ? "guest" : "signed-in (email on file)",
      created_at: new Date(r.created_at).toISOString(),
      // The order's own age in hours — the real time elapsed since the buyer
      // opened the checkout, never a fabricated or reset countdown value.
      age_hours: Math.max(0, Math.round((Date.now() - r.created_at) / 3600_000)),
    };
    if (r.status === "failed" || (r.status === "pending" && !r.session_id)) {
      // Provider/store failure: the buyer never reached a payment page (a
      // pending order with no session never got one opened for it).
      provider_failed.push({ ...entry, store_gate: storeGate.has(String(r.id)), session_opened: Boolean(r.session_id) });
    } else {
      // A hosted checkout session was actually opened and never paid.
      abandoned.push({ ...entry, reminder_eligible: Boolean(!guest && r.remind_consent === 1 && !r.remind_sent_at) });
      if (!guest && r.remind_consent === 1 && !r.remind_sent_at) reminder_eligible.push({ id: r.id, plan: r.plan, buyer: "signed-in (email on file)" });
    }
  }
  return json({
    cutoff: new Date(cutoff).toISOString(),
    abandoned_count: abandoned.length,
    provider_failed_count: provider_failed.length,
    reminder_eligible_count: reminder_eligible.length,
    abandoned,
    provider_failed,
    reminder_eligible,
  }, 200, { "Cache-Control": "no-store" });
}

// The one-time reminder send path claims the order atomically FIRST: the UPDATE
// flips remind_sent_at in the same statement that tests it is still null, so the
// send can never fire twice, even across concurrent runs. The caller sends the
// email only when this returns true.
async function claimReminder(env, orderId) {
  const res = await env.DB.prepare(
    "UPDATE orders SET remind_sent_at = ? WHERE id = ? AND remind_consent = 1 AND remind_sent_at IS NULL AND status = 'pending'",
  ).bind(new Date().toISOString(), orderId).run();
  return Boolean(res?.meta?.changes > 0);
}

// Explicit, unchecked-by-default buyer consent for exactly one payment reminder.
// Stored only for a signed-in buyer with a verified email on the account — a
// guest order has no verified identity, so it can never be reminded.
async function handleRemindConsent(request, env) {
  if (!env.DB) return json({ error: "database_unavailable" }, 503);
  const user = await currentUser(env, request);
  if (!user || !user.email) return json({ error: "sign_in_required" }, 403);
  const form = await request.formData();
  const orderId = String(form.get("order_id") || "");
  const next = String(form.get("next") || "/");
  const back = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const consent = form.get("consent") === "on" || form.get("consent") === "true";
  const order = await env.DB.prepare("SELECT id, user_id FROM orders WHERE id = ?").bind(orderId).first();
  const matches = order && order.user_id && (String(order.user_id) === String(user.id ?? user.email) || String(order.user_id) === String(user.email));
  if (consent && matches) {
    await env.DB.prepare("UPDATE orders SET remind_consent = 1 WHERE id = ?").bind(orderId).run();
  } else if (!consent && matches) {
    await env.DB.prepare("UPDATE orders SET remind_consent = 0 WHERE id = ?").bind(orderId).run();
  }
  return new Response(null, { status: 303, headers: { Location: `${new URL(request.url).origin}${back}` } });
}


// ---------------------------------------------------------------- router

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || url.pathname;
  const method = request.method;
  try {
    if (path === "/api/auth/config" && method === "GET") return handleAuthConfig(env);
    if (path === "/api/auth/google/start" && method === "GET") return await handleGoogleStart(request, env);
    if (path === "/api/auth/google/callback" && method === "GET") return await handleGoogleCallback(request, env);
    if (path === "/api/auth/me" && method === "GET") return await handleAuthMe(request, env);
    if (path === "/api/auth/logout" && method === "POST") return await handleLogout(request, env);
    if (path === "/api/pay/plan" && method === "GET") return await handlePayPlan(request, env);
    if (path === "/api/pay/checkout" && method === "GET") return handleCheckout(request, env);
    if (path === "/api/pay/return" && method === "GET") return await handlePayReturn(request, env);
    if (path === "/api/pay/webhook" && method === "POST") return await handleWebhook(request, env);
    if (path === "/api/pay/portal" && method === "GET") return handlePortal(request, env);
    if (path === "/api/pay/restore" && method === "GET") return await handleRestore(request, env);
    if (path === "/api/pay/status" && method === "GET") return handlePayStatus(env);
    if (path === "/api/pay/abandoned" && method === "GET") return await handleAbandoned(request, env);
    if (path === "/api/pay/remind-consent" && method === "POST") return await handleRemindConsent(request, env);
    if (path === "/api/exports" && method === "POST") return await handleExports(request, env);
    if (path === "/api/_site/contact" && method === "POST") return await handleContact(request, env);
    // The measurement kit's one aggregate endpoint: {name, path, props, sid}, empty sid
    // allowed (aggregate mode). Owner 2026-12 (conversion check step 1, measurement
    // truth): the "visit" step is recorded server-side, so every event is stored in D1.
    // An automated browser's events carry probe: 1 — kept for QA, never counted as
    // visits. Storage is best effort: the kit never reads the response, so a full or
    // missing database still answers 204.
    if (path === "/api/_site/events" && (method === "POST" || method === "GET")) return await handleEvents(request, env);
    return json({ error: "not_found" }, 404);
  } catch (err) {
    console.error("api_error", path, err && err.message);
    return json({ error: "internal_error" }, 500);
  }
}
