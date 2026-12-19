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
// single-release, pro, pro-annual, studio, studio-annual. Products made earlier
// under the legacy tiers (release-pass $5, plus $9, plus-annual $90, pro $19,
// pro-annual $190) are archived on sight: a price change makes a new product
// and archives the old one, never edits a price.
const TIERS = [
  {
    tier: "single-release",
    kind: "onetime",
    name: "Single Release",
    description: "One $4.99 Music Visualizer export at up to 4K 60fps, all styles.",
    price: "4.99",
  },
  {
    tier: "pro",
    kind: "subscription",
    billingPeriod: "monthly",
    name: "Pro",
    description: "Music Visualizer Pro, $7 per month, 120 exports at up to 4K 60fps.",
    price: "7.00",
  },
  {
    tier: "pro-annual",
    kind: "subscription",
    billingPeriod: "yearly",
    name: "Pro Annual",
    description: "Music Visualizer Pro, $70 per year (120 exports a month).",
    price: "70.00",
  },
  {
    tier: "studio",
    kind: "subscription",
    billingPeriod: "monthly",
    name: "Studio",
    description: "Music Visualizer Studio, $19 per month, 400 exports, batch of 10.",
    price: "19.00",
  },
  {
    tier: "studio-annual",
    kind: "subscription",
    billingPeriod: "yearly",
    name: "Studio Annual",
    description: "Music Visualizer Studio, $190 per year (400 exports a month).",
    price: "190.00",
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
  // A retired product (archived on a price change) must not be found again,
  // or the next run would mismatch its price instead of upserting the new one.
  const retired = (p) => /archiv|inactive|retired/i.test(String(p?.status ?? ""));
  if (useMeta) {
    const byMeta = list.find(
      (p) =>
        p?.metadata?.shipsite_project_id === projectId &&
        p?.metadata?.shipsite_tier_id === tier &&
        !retired(p),
    );
    if (byMeta) return byMeta;
  }
  // Fallback: exact name inside this site's own store only.
  return list.find((p) => p?.name === name && !retired(p)) ?? null;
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
  let found = findExisting(pool, t.tier, t.name, existing.meta);
  if (found) {
    const usd = priceOf(found);
    if (usd && usd !== t.price) {
      // A price change makes a new product and archives the old one, never
      // edits a price (the legacy $19 Pro carries this tier id under the old
      // contract). Archive it, then create the contract's product below.
      console.log(`PRICE CHANGED ${t.tier}: waffo=${usd} contract=${t.price} — archiving the old product`);
      const retirePath =
        t.kind === "onetime"
          ? "/v1/actions/onetime-product/update-status"
          : "/v1/actions/subscription-product/update-status";
      const a = await call(retirePath, { id: found.id, status: "inactive" });
      if (a.status !== 200) {
        console.error(`ARCHIVE FAILED ${found.id}`, a.status, a.text || JSON.stringify(a.data));
        process.exit(4);
      }
      console.log(`ARCHIVED old ${t.tier} -> ${found.id}`);
      found = null;
    }
    if (found) {
      products[t.tier] = found.id;
      console.log(`UPSURVIVED ${t.tier} -> ${found.id} (exists, USD ${usd ?? "?"}, status ${found.status ?? "?"})`);
      if (t.kind === "onetime") await activate("/v1/actions/onetime-product/update-status", found.id, found.status);
      else await activate("/v1/actions/subscription-product/update-status", found.id, found.status);
      continue;
    }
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

// Products made under the retired tiers (release-pass $5, plus $9,
// plus-annual $90) have no contract tier: archive them on sight so the store
// holds only what the contract sells. Tidiness, not correctness — never fatal.
const LEGACY_TIERS = [
  { tier: "release-pass", kind: "onetime" },
  { tier: "plus", kind: "subscription" },
  { tier: "plus-annual", kind: "subscription" },
];
for (const l of LEGACY_TIERS) {
  const pool = l.kind === "onetime" ? existing.onetime : existing.subscription;
  const stale = pool.find(
    (p) =>
      p?.metadata?.shipsite_project_id === projectId &&
      p?.metadata?.shipsite_tier_id === l.tier &&
      !/archiv|inactive|retired/i.test(String(p?.status ?? "")),
  );
  if (!stale) continue;
  const retirePath =
    l.kind === "onetime"
      ? "/v1/actions/onetime-product/update-status"
      : "/v1/actions/subscription-product/update-status";
  const a = await call(retirePath, { id: stale.id, status: "inactive" });
  console.log(
    a.status === 200
      ? `ARCHIVED retired ${l.tier} -> ${stale.id}`
      : `ARCHIVE FAILED (kept) ${l.tier} ${a.status} ${a.text || JSON.stringify(a.data)}`,
  );
}

console.log(`WAFFO_PRODUCTS_JSON=${JSON.stringify(products)}`);
