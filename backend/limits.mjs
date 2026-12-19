// The pricing contract's tier limits in one place (read_plan("pricing.md") §3,
// contract monetization/1.3). GET /api/pay/plan's "plans", the export counter and
// the free-limit guard all read these, so the pricing page, the checkout and the
// Worker enforce the same numbers. Tier ids are the approved contract's
// hyphenated ids: creator, creator-annual, studio, studio-annual, release-pass.
const CREATOR_LIMITS = {
  monthly_exports: 30,
  max_resolution: "4k",
  max_fps: 60,
  watermark: false,
  commercial_license: true,
  brand_kit: true,
  batch_export_max: 5,
};

const STUDIO_LIMITS = {
  monthly_exports: 200,
  max_resolution: "4k",
  max_fps: 60,
  watermark: false,
  commercial_license: true,
  client_delivery_license: true,
  brand_kit: true,
  batch_export_max: 20,
  priority_support: true,
  // Sold first, fulfilled when the cloud lane ships (contract quality_lane:
  // "开通前不计费") — never presented as live until it is.
  cloud_fast_render: true,
};

export const PLAN_LIMITS = {
  free: {
    monthly_exports: 10,
    max_resolution: "1080p",
    max_fps: 30,
    watermark: false,
    sign_up_required: false,
    commercial_license: false,
  },
  creator: CREATOR_LIMITS,
  "creator-annual": { ...CREATOR_LIMITS, yearly: true },
  studio: STUDIO_LIMITS,
  "studio-annual": { ...STUDIO_LIMITS, yearly: true },
  "release-pass": {
    // One-time credit pack: 5 exports in total, they never expire.
    monthly_exports: 5,
    total_exports: 5,
    max_resolution: "4k",
    max_fps: 60,
    watermark: false,
    commercial_license: true,
    never_expires: true,
    one_time: true,
  },
};

// The pricing contract's prices in USD (monetization/1.3): Creator $7.99/mo with
// a $1 first month for new customers, $79/yr; Studio $19.99/mo, $199/yr;
// Release Pass $4.99 once.
export const PLAN_PRICES = {
  free: 0,
  creator: 7.99,
  "creator-annual": 79,
  studio: 19.99,
  "studio-annual": 199,
  "release-pass": 4.99,
};

// The entry offer (contract intro_offer): Creator's first month at $1, new
// customers only, enforced at checkout (first purchase only) — never a typed
// price on a card.
export const INTRO_OFFER = {
  tier: "creator",
  price_usd: 1,
  code: "FIRST1",
  label: "$1 for your first month — new customers only, then $7.99/mo, cancel anytime",
};

export function tierAllowance(tier) {
  return PLAN_LIMITS[tier]?.monthly_exports ?? PLAN_LIMITS.free.monthly_exports;
}

/** "2027-02" for February 2027. */
export function periodNow(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The first day of the next period, "2027-02-01". */
export function nextPeriodStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}

/** The next paid tier's hint for the export counter's upgrade_hint (never a buy button itself). */
export function upgradeHint(tier) {
  if (tier === "free") {
    return { tier: "creator", price_usd: 7.99, intro_price_usd: 1, monthly_exports: 30, max_resolution: "4k", max_fps: 60 };
  }
  if (tier === "creator" || tier === "creator-annual") {
    return { tier: "studio", price_usd: 19.99, monthly_exports: 200 };
  }
  return null;
}
