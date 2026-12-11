import http from "k6/http";
import { check, fail, sleep } from "k6";
import { Rate } from "k6/metrics";

const baseUrl = (__ENV.K6_SUPABASE_URL || "").replace(/\/+$/, "");
const publishableKey = __ENV.K6_SUPABASE_PUBLISHABLE_KEY || "";
const testEmail = __ENV.K6_TEST_EMAIL || "";
const testPassword = __ENV.K6_TEST_PASSWORD || "";
const profile = (__ENV.K6_PROFILE || "load").toLowerCase();
const targetVus = Number(__ENV.K6_TARGET_VUS || (profile === "stress" ? 200 : 100));
const failureTarget = Number(__ENV.K6_FAILURE_RATE_TARGET || 0.01);
const p95TargetMs = Number(__ENV.K6_P95_TARGET_MS || 500);
const minimumExpectedVus = profile === "smoke" ? 1 : profile === "stress" ? targetVus : 100;
const timeoutRate = new Rate("request_timeouts");
const profiles = {
  smoke: { vus: 1, stages: [{ duration: "30s", target: 1 }, { duration: "5s", target: 0 }] },
  load: { vus: 100, hold: "1m" },
  stress: { vus: 200, hold: "1m" },
  spike: { vus: 100, stages: [{ duration: "10s", target: 1 }, { duration: "5s", target: 100 }, { duration: "1m", target: 100 }, { duration: "5s", target: 1 }, { duration: "10s", target: 0 }] },
  endurance: { vus: 100, hold: "5m" },
};

function isLocalUrl(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url);
}

function loadStages() {
  const selected = profiles[profile];
  if (!selected) fail("K6_PROFILE must be smoke, load, stress, spike, or endurance.");
  if (selected.stages) return selected.stages;
  const target = profile === "stress" ? targetVus : Math.max(targetVus, selected.vus);
  if (!Number.isInteger(target) || target < (profile === "smoke" ? 1 : 100) || target > 500) {
    fail("K6_TARGET_VUS must be between 100 and 500 for load, stress, spike, and endurance profiles.");
  }
  const hold = profile === "endurance" ? (__ENV.K6_HOLD_DURATION || selected.hold) : (__ENV.K6_HOLD_DURATION || selected.hold);
  const holdMatch = /^(\d+)(s|m)$/.exec(hold);
  if (!holdMatch) fail("K6_HOLD_DURATION must use seconds or minutes, such as 1m.");
  const holdSeconds = Number(holdMatch[1]) * (holdMatch[2] === "m" ? 60 : 1);
  if (profile !== "smoke" && holdSeconds < 60) fail("Load, stress, spike, and endurance hold phases must last at least one minute.");
  return [
    { duration: "15s", target: Math.min(10, target) },
    { duration: "15s", target },
    { duration: hold, target },
    { duration: "15s", target: 0 },
  ];
}

export const options = {
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
  scenarios: {
    account_sync: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: loadStages(),
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    http_req_failed: [`rate<${failureTarget}`],
    http_req_duration: [`p(95)<${p95TargetMs}`],
    request_timeouts: ["rate<0.01"],
    vus: [`value>=${minimumExpectedVus}`],
  },
};

export function setup() {
  if (!baseUrl || !publishableKey || !testEmail || !testPassword) {
    fail("Set K6_SUPABASE_URL, K6_SUPABASE_PUBLISHABLE_KEY, K6_TEST_EMAIL, and K6_TEST_PASSWORD.");
  }
  if (!isLocalUrl(baseUrl) && __ENV.K6_ALLOW_REMOTE !== "true") {
    fail("Remote load is blocked unless the explicitly authorized run sets K6_ALLOW_REMOTE=true.");
  }
  if (!isLocalUrl(baseUrl) && !baseUrl.startsWith("https://")) {
    fail("Remote load targets must use HTTPS.");
  }
  if (!Number.isFinite(failureTarget) || failureTarget <= 0 || failureTarget >= 1
      || !Number.isFinite(p95TargetMs) || p95TargetMs <= 0) {
    fail("Performance thresholds must be positive and the failure-rate threshold must be below 1.");
  }

  const response = http.post(
    `${baseUrl}/auth/v1/token?grant_type=password`,
    JSON.stringify({ email: testEmail, password: testPassword }),
    { headers: { apikey: publishableKey, "Content-Type": "application/json" }, timeout: "15s" },
  );
  if (!check(response, { "isolated test account authenticates": result => result.status === 200 })) {
    fail(`Authentication setup failed with HTTP ${response.status}.`);
  }
  const userId = response.json("user.id");
  const token = response.json("access_token");
  if (typeof userId !== "string" || typeof token !== "string") {
    fail("Authentication setup returned no usable session.");
  }
  return { token, userId };
}

function readResource(path, label, session) {
  const response = http.get(`${baseUrl}${path}`, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${session.token}`,
      Accept: "application/json",
    },
    tags: { endpoint: label },
    timeout: "15s",
  });
  timeoutRate.add(response.status === 0 && /timeout/i.test(response.error || ""));
  check(response, { [`${label} returns HTTP 200`]: result => result.status === 200 });
}

export default function (session) {
  const ownerFilter = `user_id=eq.${encodeURIComponent(session.userId)}`;
  readResource(`/rest/v1/nutryza_profiles?select=user_id,updated_at&${ownerFilter}&limit=1`, "profile_read", session);
  readResource(`/rest/v1/nutryza_food_entries?select=id,updated_at&${ownerFilter}&limit=50`, "food_entry_read", session);
  readResource(`/rest/v1/nutryza_user_preferences?select=user_id,updated_at&${ownerFilter}&limit=1`, "preferences_read", session);
  sleep(0.5);
}
