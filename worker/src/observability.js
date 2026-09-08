// Observability for the Bring! → TRMNL plugin.
//
// Three layers, in increasing order of durability:
//
//   1. console events — structured objects picked up by Workers Logs. Rich, but
//      short retention, so they answer "what is happening right now".
//   2. health records — per-user state in KV. Written ONLY when a user's state
//      actually changes, because the KV free tier allows 1k writes/day and we
//      serve ~3.5k markup requests/day. Answers "is this user broken, and since
//      when".
//   3. postmortems — a snapshot captured at uninstall and kept for a year.
//      Answers "what was this person seeing when they gave up".
//
// PRIVACY: nothing here ever records an email address, a password, or a bearer
// token. Users appear as `ref` — a truncated SHA-256 that is stable across
// requests but not reversible — so a single user can be followed through the
// logs without their identity being stored.

const SVC = "bring-trmnl";
const HEALTH_PREFIX = "health:";
const POSTMORTEM_PREFIX = "postmortem:";
const POSTMORTEM_TTL = 60 * 60 * 24 * 365; // keep uninstall evidence for a year

// Stable pseudonymous id for a secret (bearer token or email address).
// Truncated to 6 bytes: plenty to distinguish ~100 users, useless to reverse.
export async function ref(secret) {
  const data = new TextEncoder().encode(String(secret || ""));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest).slice(0, 6))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Workers Logs indexes the fields of a logged object, so pass one object rather
// than an interpolated string — that keeps `event`, `ref`, `status` filterable.
export function logEvent(event, fields = {}) {
  console.log({ svc: SVC, event, ...fields });
}

export function logError(event, fields = {}) {
  console.error({ svc: SVC, event, ...fields });
}

export async function readHealth(env, bearer) {
  try {
    const raw = await env.USERS.get(HEALTH_PREFIX + bearer);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // never let observability break a device refresh
  }
}

// Record a user's current state, writing to KV only on a genuine transition.
//
// `next` is { state: "ok" | "error", stage?, status?, message? }. Because we
// skip writes while the state is unchanged, `since` doubles as "when this state
// began" and `lastOkAt` survives an outage without costing a write per request.
export async function recordHealth(env, bearer, userRef, next) {
  try {
    const prev = await readHealth(env, bearer);
    const reason = next.state === "ok"
      ? "ok"
      : `${next.stage || "unknown"}:${next.status || 0}`;

    // Unchanged — stay silent and spend no write quota.
    if (prev && prev.state === next.state && prev.reason === reason) return prev;

    const now = new Date().toISOString();
    const rec = {
      ref: userRef,
      state: next.state,
      reason,
      stage: next.stage || null,
      status: next.status || null,
      message: String(next.message || "").slice(0, 200),
      since: now,
      prevState: prev ? prev.state : null,
      prevReason: prev ? prev.reason : null,
      // Carry the last known-good moment forward through an outage.
      lastOkAt: next.state === "ok"
        ? now
        : (prev && (prev.state === "ok" ? prev.since : prev.lastOkAt)) || null,
      // Count of times this user has flipped into a broken state.
      failures: (prev?.failures || 0) + (next.state === "error" ? 1 : 0),
    };

    await env.USERS.put(HEALTH_PREFIX + bearer, JSON.stringify(rec));

    // A transition is exactly the moment worth shouting about.
    const fields = {
      ref: userRef,
      from: prev ? prev.state : "unknown",
      to: rec.state,
      reason: rec.reason,
      lastOkAt: rec.lastOkAt,
      failures: rec.failures,
    };
    if (next.state === "ok") logEvent("health.recovered", fields);
    else logError("health.broken", { ...fields, message: rec.message });

    return rec;
  } catch (e) {
    logError("health.record_failed", { ref: userRef, message: e.message });
    return null;
  }
}

// Snapshot a departing user's state so a future "didn't work as expected" can
// actually be explained. Deliberately carries no email, password or token.
export async function writePostmortem(env, bearer, userRef, extra = {}) {
  try {
    const health = await readHealth(env, bearer);
    const rec = {
      ref: userRef,
      uninstalledAt: new Date().toISOString(),
      // The whole point: was this user broken when they left, and for how long?
      finalState: health ? health.state : "unknown",
      finalReason: health ? health.reason : null,
      lastOkAt: health ? health.lastOkAt : null,
      brokenSince: health && health.state === "error" ? health.since : null,
      failures: health ? health.failures : 0,
      ...extra,
    };
    await env.USERS.put(
      `${POSTMORTEM_PREFIX}${Date.now()}-${userRef}`,
      JSON.stringify(rec),
      { expirationTtl: POSTMORTEM_TTL },
    );
    logEvent("uninstall.postmortem", rec);
    await env.USERS.delete(HEALTH_PREFIX + bearer);
    return rec;
  } catch (e) {
    logError("uninstall.postmortem_failed", { ref: userRef, message: e.message });
    return null;
  }
}

export { HEALTH_PREFIX, POSTMORTEM_PREFIX };
