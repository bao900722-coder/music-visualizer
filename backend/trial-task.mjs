// Server-only trial_task settlement (one row per logical job into the existing
// shipsite_events table). Never called from a browser: /api/events refuses the
// name "trial_task", and this module is imported only by the Worker's own code.
//
// Fixed project (task contract): prj_a7548662-ccf. Unknowns stay null; nothing is
// inferred from the lane, page claims, price or current plan — only from the
// entitlement the settlement actually reserved.

const PROJECT_ID = "prj_a7548662-ccf";

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Deterministic row id: evs_ + first 16 lowercase hex of SHA-256 of the UTF-8
 * JSON array ["trial_task", projectId, stableJobId], so a retried settlement of
 * the same logical job lands on the same row and INSERT OR IGNORE keeps it once. */
async function trialTaskId(stableJobId) {
  const hash = await sha256Hex(JSON.stringify(["trial_task", PROJECT_ID, String(stableJobId)]));
  return `evs_${hash.slice(0, 16)}`;
}

/**
 * Settle one logical job. Called from the Worker after a server-side completion
 * report (POST /api/exports, the existing completion reporting) — never from
 * browser input.
 * @param {object} env Worker env (needs DB).
 * @param {object} t { stableJobId, access, outcome, costMicros, allowance, hit, coveredFrom, path }
 */
export async function settleTrialTask(env, t) {
  if (!env.DB) return;
  const stableJobId = t && t.stableJobId ? String(t.stableJobId).slice(0, 128) : null;
  if (!stableJobId) return; // no stable identity → no row we can keep unique per job
  const access = t.access === "paid" ? "paid" : "free";
  const outcome = t.outcome === "ok" ? "ok" : "error";
  const costMicros = Number.isFinite(t.costMicros) ? Math.max(0, Math.round(t.costMicros)) : 0;
  const allowance = Number.isFinite(t.allowance) ? Math.max(0, Math.round(t.allowance)) : null;
  const hit = t.hit ? 1 : 0;
  const coveredFrom = typeof t.coveredFrom === "string" ? t.coveredFrom : null;
  try {
    await env.DB
      .prepare(
        "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, 'trial_task', ?, ?, ?, NULL)",
      )
      .bind(
        await trialTaskId(stableJobId),
        typeof t.path === "string" ? t.path.slice(0, 512) : "/",
        JSON.stringify({
          project: PROJECT_ID,
          stable_job_id: stableJobId,
          access,
          outcome,
          cost_micros: costMicros,
          allowance,
          hit,
          covered_from: coveredFrom,
        }),
        new Date().toISOString(),
      )
      .run();
  } catch (err) {
    console.error("trial_task_settlement_failed", err && err.message);
  }
}
