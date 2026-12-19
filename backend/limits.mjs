// The pricing contract's tier limits in one place (read_plan("pricing.md") §3/§4).
// GET /api/pay/plan's "plans", the export counter and the free-limit guard all read
// these, so the pricing page, the checkout and the Worker enforce the same numbers.
// Tier ids are the approved contract's hyphenated ids: free, single-release,
// pro, pro-annual, studio, studio-annual. Single Release is one export in
// total (not per month): monthly_exports counts its whole allowance.
const PRO_LIMITS = {
  monthly_exports: 120,
  max_resolution: "4k",
  max_fps: 60,
  styles: 24,
  watermark: false,
  commercial_license: true,
  presets: true,
};

const STUDIO_LIMITS = {
  monthly_exports: 400,
  max_resolution: "4k",
  max_fps: 60,
  styles: 24,
  watermark: false,
  commercial_license: true,
  presets: true,
  batch_export_max: 10,
};

export const PLAN_LIMITS = {
  free: {
    monthly_exports: 30,
    max_resolution: "1080p",
    max_fps: 30,
    styles: 12,
    watermark: false,
    sign_up_required: false,
    commercial_license: false,
  },
  "single-release": {
    monthly_exports: 1,
    max_resolution: "4k",
    max_fps: 60,
    styles: 24,
    watermark: false,
    commercial_license: true,
    presets: true,
    one_time: true,
  },
  pro: PRO_LIMITS,
  "pro-annual": { ...PRO_LIMITS, yearly: true },
  studio: STUDIO_LIMITS,
  "studio-annual": { ...STUDIO_LIMITS, yearly: true },
};

// The pricing contract's prices in USD (Single Release is one-time; the annual
// tiers bill yearly: Pro $70/yr, Studio $190/yr, as the contract freezes them).
export const PLAN_PRICES = {
  free: 0,
  "single-release": 4.99,
  pro: 7,
  "pro-annual": 70,
  studio: 19,
  "studio-annual": 190,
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
  if (tier === "free") return { tier: "pro", price_usd: 7, monthly_exports: 120, max_resolution: "4k" };
  if (tier === "single-release") return { tier: "pro", price_usd: 7, monthly_exports: 120, max_fps: 60 };
  if (tier === "pro" || tier === "pro-annual") {
    return { tier: "studio", price_usd: 19, monthly_exports: 400, batch_export_max: 10 };
  }
  return null;
}
