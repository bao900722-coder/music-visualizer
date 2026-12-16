// The pricing contract's tier limits in one place (read_plan("pricing.md") §4).
// GET /api/pay/plan's "plans", the export counter and the free-limit guard all read
// these, so the pricing page, the checkout and the Worker enforce the same numbers.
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
  plus: {
    monthly_exports: 120,
    max_resolution: "4k",
    max_fps: 30,
    styles: 24,
    watermark: false,
    commercial_license: true,
    presets: true,
  },
  pro: {
    monthly_exports: 400,
    max_resolution: "4k",
    max_fps: 60,
    styles: 24,
    watermark: false,
    commercial_license: true,
    presets: true,
    brand_kit: true,
    batch_export_max: 10,
  },
  release_pass: {
    monthly_exports: 400,
    max_resolution: "4k",
    max_fps: 60,
    styles: 24,
    watermark: false,
    commercial_license: true,
    presets: true,
    brand_kit: true,
    batch_export_max: 5,
    duration_days: 7,
    one_time: true,
  },
};

// The pricing contract's prices in USD (Release Pass is one-time; others per month).
export const PLAN_PRICES = { free: 0, plus: 9, pro: 19, release_pass: 5 };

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
  if (tier === "free") return { tier: "plus", price_usd: 9, monthly_exports: 120, max_resolution: "4k" };
  if (tier === "plus") return { tier: "pro", price_usd: 19, monthly_exports: 400, max_fps: 60 };
  return null;
}
