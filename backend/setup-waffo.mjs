// Idempotent Waffo product upsert for this site (the committed setup step).
// Reads credentials from the environment:
//   WAFFO_MERCHANT_ID, WAFFO_PRIVATE_KEY, WAFFO_STORE_ID, SHIPSITE_PROJECT_ID
// Looks up products by shipsite_project_id/shipsite_tier_id metadata in this
// site's own store (fallback: exact product name), creates the missing ones
// with exact frozen prices, and prints WAFFO_PRODUCTS_JSON for wrangler.toml.
// Never edits a price; a price mismatch is reported, not changed.
import { createHash, createSign } from "node:crypto";

const BASE = "https://api.waffo.ai";
const merchantId = process.env.WAFFO_MERCHANT_ID;
const privateKey = (process.env.WAFFO_PRIVATE_KEY || "").replace(/\\n/g, "\n");
const storeId = process.env.WAFFO_STORE_ID;
const projectId = process.env.SHIPSITE_PROJECT_ID;
if (!merchantId || !privateKey || !storeId || !projectId) {
  console.error("missing WAFFO_MERCHANT_ID/WAFFO_PRIVATE_KEY/WAFFO_STORE_ID/SHIPSITE_PROJECT_ID");
  process.exit(2);
}

// Tier ids are the approved pricing contract's (read_plan("pricing.md") §3):
// creator, creator-annual, studio, studio-annual, release-pass. The contract
// changed since the first store setup (plus/pro are gone; Release Pass is $4.99
// for 5 never-expiring exports): a product whose stored price no longer matches
// the contract is superseded by a NEW product at the contract price (a price is
// never edited), and the superseded product is archived best-effort.
const TIERS = [
  {
    tier: "release-pass",
    kind: "onetime",
    name: "Release Pass",
    description: "One-time $4.99 pass — 5 4K/60fps exports that never expire.",
    price: "4.99",
    previousPrices: ["5.00"],
  },
  {
    tier: "creator",
    kind: "subscription",
    billingPeriod: "monthly",
    name: "Creator",
    description: "Music Visualizer Creator, $7.99 per month (first month $1 for new customers).",
    price: "7.99",
  },
  {
    tier: "creator-annual",
    kind: "subscription",
    billingPeriod: "yearly",
    name: "Creator Annual",
    description: "Music Visualizer Creator, $79 per year (about $6.58 a month).",
    price: "79.00",
  },
  {
    tier: "studio",
    kind: "subscription",
    billingPeriod: "monthly",
    name: "Studio",
    description: "Music Visualizer Studio, $19.99 per month.",
    price: "19.99",
    previousPrices: ["19.00"], // the retired Plus/Pro-era $19.00 product
  },
  {
    tier: "studio-annual",
    kind: "subscription",
    billingPeriod: "yearly",
    name: "Studio Annual",
    description: "Music Visualizer Studio, $199 per year (about $16.58 a month).",
    price: "199.00",
    previousPrices: ["190.00"], // the retired Pro-era $190 annual product
  },
];

async function call(path, body, idempotencyKey) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bodyStr = JSON.stringify(body ?? {});
  const bodyHash = createHash("sha256").update(bodyStr).digest("base64");
  const canonical = `POST\n${path}\n${timestamp}\n${bodyHash}`;
  const signature = createSign("sha256").update(canonical).sign(privateKey, "base64");
  const headers = {
    "Content-Type": "application/json",
    "X-Merchant-Id": merchantId,
    "X-Timestamp": timestamp,
    "X-Signature": signature,
  };
  if (idempotencyKey) headers["X-Idempotency-Key"] = idempotencyKey;
  const res = await fetch(BASE + path, { method: "POST", headers, body: bodyStr });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* keep raw */ }
  return { status: res.status, data, text: data ? undefined : text };
}

// Waffo lists products with top-level queries, not through store(id){...}.
const LIST_WITH_META = `query ($storeId: String!) {
  onetimeProducts(storeId: $storeId) {
    id name status metadata prices { currency priceInfo { amount taxCategory } }
  }
  subscriptionProducts(storeId: $storeId) {
    id name billingPeriod status metadata prices { currency priceInfo { amount taxCategory } }
  }
}`;
const LIST_NO_META = `query ($storeId: String!) {
  onetimeProducts(storeId: $storeId) {
    id name status prices { currency priceInfo { amount taxCategory } }
  }
  subscriptionProducts(storeId: $storeId) {
    id name billingPeriod status prices { currency priceInfo { amount taxCategory } }
  }
}`;

async function listProducts(withMeta) {
  const r = await call("/v1/graphql", {
    query: withMeta ? LIST_WITH_META : LIST_NO_META,
    variables: { storeId },
  });
  if (r.status !== 200 || !r.data) {
    console.error("graphql list failed", r.status, r.text || JSON.stringify(r.data));
    process.exit(3);
  }
  const errors = r.data?.errors;
  if (errors) {
    if (withMeta) return listProducts(false); // metadata not queryable here
    console.error("graphql errors", JSON.stringify(errors));
    process.exit(3);
  }
  const d = r.data?.data ?? r.data;
  if (!d?.onetimeProducts || !d?.subscriptionProducts) {
    console.error("unexpected graphql shape", JSON.stringify(r.data).slice(0, 400));
    process.exit(3);
  }
  return { onetime: d.onetimeProducts, subscription: d.subscriptionProducts, meta: withMeta };
}

function findExisting(list, tier, name, useMeta) {
  if (useMeta) {
    const byMeta = list.filter(
      (p) =>
        p?.metadata?.shipsite_project_id === projectId &&
        p?.metadata?.shipsite_tier_id === tier,
    );
    if (byMeta.length) return byMeta.find((p) => p?.status === "active") ?? byMeta[0];
  }
  // Fallback: exact name inside this site's own store only. Prefer an active
  // product so an archived one never wins a name-only match.
  const byName = list.filter((p) => p?.name === name);
  if (!byName.length) return null;
  return byName.find((p) => p?.status === "active") ?? byName[0];
}

function priceOf(p) {
  const usd = (p?.prices ?? []).find((x) => x?.currency === "USD");
  return usd?.priceInfo?.amount ?? null;
}

async function activate(path, id, status) {
  if (!status || status === "active") return;
  const r = await call(path, { id, status: "active" });
  if (r.status !== 200) {
    console.error(`ACTIVATE FAILED ${id}`, r.status, r.text || JSON.stringify(r.data));
    process.exit(6);
  }
}

const products = {};
const existing = await listProducts(true);

for (const t of TIERS) {
  const pool = t.kind === "onetime" ? existing.onetime : existing.subscription;
  const found = findExisting(pool, t.tier, t.name, existing.meta);
  if (found) {
    const usd = priceOf(found);
    if (usd && usd !== t.price && !(t.previousPrices ?? []).includes(usd)) {
      console.error(`PRICE MISMATCH ${t.tier}: waffo=${usd} contract=${t.price} — not edited`);
      process.exit(4);
    }
    if (usd && usd !== t.price) {
      // The contract changed this tier's price: a NEW product carries the new
      // price (a price is never edited), the superseded product is archived
      // best-effort, and checkout charges with the new id from here on.
      const body = {
        storeId,
        name: t.name,
        description: t.description,
        prices: { USD: { amount: t.price, taxCategory: "digital_goods" } },
        metadata: { shipsite_project_id: projectId, shipsite_tier_id: t.tier },
      };
      if (t.kind === "subscription") body.billingPeriod = t.billingPeriod;
      const path =
        t.kind === "onetime"
          ? "/v1/actions/onetime-product/create-product"
          : "/v1/actions/subscription-product/create-product";
      const r = await call(path, body, `create-product-${projectId}-${t.tier}-v2`);
      const product = r.data?.data?.product ?? r.data?.product ?? null;
      const id = product?.id ?? null;
      if (r.status !== 200 || !id) {
        console.error(`CREATE FAILED (price change) ${t.tier}`, r.status, r.text || JSON.stringify(r.data));
        process.exit(5);
      }
      console.log(`UPCREATED ${t.tier} -> ${id} (USD ${t.price}, replaces ${found.id} at USD ${usd})`);
      if (t.kind === "onetime") {
        await activate("/v1/actions/onetime-product/update-status", id, product?.status);
      } else {
        await activate("/v1/actions/subscription-product/update-status", id, product?.status);
      }
      try {
        const ap = t.kind === "onetime" ? "/v1/actions/onetime-product/update-status" : "/v1/actions/subscription-product/update-status";
        const ar = await call(ap, { id: found.id, status: "inactive" });
        console.log(`ARCHIVED ${found.id}: ${ar.status}`);
      } catch (err) {
        console.log(`ARCHIVE SKIPPED ${found.id}: ${err && err.message}`);
      }
      products[t.tier] = id;
      continue;
    }
    products[t.tier] = found.id;
    console.log(`UPSURVIVED ${t.tier} -> ${found.id} (exists, USD ${usd ?? "?"}, status ${found.status ?? "?"})`);
    if (t.kind === "onetime") {
      await activate("/v1/actions/onetime-product/update-status", found.id, found.status);
    } else {
      await activate("/v1/actions/subscription-product/update-status", found.id, found.status);
    }
    continue;
  }
  const prices = { USD: { amount: t.price, taxCategory: "digital_goods" } };
  const body = {
    storeId,
    name: t.name,
    description: t.description,
    prices,
    metadata: { shipsite_project_id: projectId, shipsite_tier_id: t.tier },
  };
  if (t.kind === "subscription") body.billingPeriod = t.billingPeriod;
  const path =
    t.kind === "onetime"
      ? "/v1/actions/onetime-product/create-product"
      : "/v1/actions/subscription-product/create-product";
  const r = await call(path, body, `create-product-${projectId}-${t.tier}-v1`);
  const product = r.data?.data?.product ?? r.data?.product ?? null;
  const id = product?.id ?? null;
  if (r.status !== 200 || !id) {
    console.error(`CREATE FAILED ${t.tier}`, r.status, r.text || JSON.stringify(r.data));
    process.exit(5);
  }
  products[t.tier] = id;
  console.log(`UPCREATED ${t.tier} -> ${id} (USD ${t.price}, status ${product?.status ?? "?"})`);
  if (t.kind === "onetime") {
    await activate("/v1/actions/onetime-product/update-status", id, product?.status);
  } else {
    await activate("/v1/actions/subscription-product/update-status", id, product?.status);
  }
}

console.log(`WAFFO_PRODUCTS_JSON=${JSON.stringify(products)}`);

// The contract's intro offer (pricing contract intro_offer): Creator's first
// month at $1 for new customers. One coupon (fixed $6.99 off, Creator monthly
// product only, one discounted period) with one promotion code carrying the
// only first-purchase restriction the platform offers (per-customer limit 1,
// checked when the order is placed). Idempotent: the fixed idempotency key
// replays the same coupon on rerun instead of duplicating it. Coupons are
// scoped to store AND environment, so this runs against each key separately;
// the coupon id goes into wrangler.toml per environment and checkout sends the
// code string only when the id for this environment is bound.
// The route comes from the official SDK @waffo/pancake-ts 0.30.0
// (dist/index.js posts CreateCouponParams to this exact path). The fixed
// idempotency key keeps reruns idempotent: a rerun replays the same coupon
// (same id) instead of duplicating it.
let couponId = null, couponPathUsed = "", couponStatus = 0, couponRaw = "", found = null;
{
  const couponPath = "/v1/actions/coupon/create-coupon";
  const couponRes = await call(
    couponPath,
    {
      storeId,
      name: "Creator first month $1 (new customers)",
      discount: { type: "fixed_amount", amountOff: { USD: "6.99" } },
      duration: "once",
      productIds: [products.creator],
      promotionCodes: [{ code: "FIRST1", restrictions: { perCustomerLimit: 1 } }],
    },
    `coupon-${projectId}-creator-intro`,
  );
  found = couponRes.data?.data?.coupon ?? couponRes.data?.coupon ?? couponRes.data?.data ?? null;
  couponId = found?.id ?? null;
  couponStatus = couponRes.status;
  couponRaw = couponRes.text || JSON.stringify(couponRes.data) || "";
  if (couponId) couponPathUsed = couponPath;
  console.log(`COUPON ROUTE ${couponPath} -> ${couponStatus} ${couponRaw.slice(0, 300)}`);
}
if (!couponId) {
  console.error(`COUPON FAILED`, couponStatus, couponRaw.slice(0, 400));
  process.exit(7);
}
const couponCode = found?.code ?? "(none)";
console.log(`COUPON OK creator-intro -> ${couponId} via ${couponPathUsed} (Waffo code ${couponCode}, per-customer limit 1)`);
console.log(`WAFFO_COUPONS_JSON=${JSON.stringify({ creator: couponId, code: couponCode })}`);

// Cleanup: tiers the contract retired (plus, plus-annual, pro, pro-annual from
// the earlier ladder) stay in this store only as inactive products, so nothing
// outside the contract's prices is ever buyable from this site.
const contractTiers = new Set(TIERS.map((t) => t.tier));
const retiredNames = new Set(["Plus", "Plus Annual", "Pro", "Pro Annual"]);
const all = await listProducts(true);
const pool = [...(all.onetime ?? []), ...(all.subscription ?? [])];
for (const p of pool) {
  const mine =
    (all.meta && p?.metadata?.shipsite_project_id === projectId) ||
    retiredNames.has(p?.name ?? "");
  const mineTier = all.meta ? p?.metadata?.shipsite_tier_id : retiredNames.has(p?.name ?? "") ? p?.name : null;
  if (!mine || !mineTier || contractTiers.has(mineTier)) continue;
  if (p?.status !== "active") continue;
  try {
    const kind = (p?.billingPeriod ? "subscription" : "onetime");
    const ar = await call(`/v1/actions/${kind}-product/update-status`, { id: p.id, status: "inactive" });
    console.log(`RETIRED ${mineTier} ${p.id} (USD ${priceOf(p) ?? "?"}): ${ar.status}`);
  } catch (err) {
    console.log(`RETIRE SKIPPED ${p.id}: ${err && err.message}`);
  }
}
