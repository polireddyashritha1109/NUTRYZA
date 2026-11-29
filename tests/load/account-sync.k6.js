import http from "k6/http";
import { check, fail, sleep } from "k6";

const baseUrl = (__ENV.K6_SUPABASE_URL || "").replace(/\/+$/, "");
const publishableKey = __ENV.K6_SUPABASE_PUBLISHABLE_KEY || "";
const testEmail = __ENV.K6_TEST_EMAIL || "";
const testPassword = __ENV.K6_TEST_PASSWORD || "";
const configuredVus = Number(__ENV.K6_VUS || 10);
const duration = __ENV.K6_DURATION || "1m";
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(baseUrl);
const durationMatch = /^(\d+)(s|m)$/.exec(duration);
const durationSeconds = durationMatch ? Number(durationMatch[1]) * (durationMatch[2] === "m" ? 60 : 1) : 0;

export const options = {
  vus: Math.min(Math.max(1, configuredVus), 50),
  duration,
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<750"],
  },
};

export function setup() {
  if (!baseUrl || !publishableKey || !testEmail || !testPassword) {
    fail("Set K6_SUPABASE_URL, K6_SUPABASE_PUBLISHABLE_KEY, K6_TEST_EMAIL, and K6_TEST_PASSWORD.");
  }
  if (!isLocal && __ENV.K6_ALLOW_REMOTE !== "true") {
    fail("Remote load is blocked by default. Confirm authorization with K6_ALLOW_REMOTE=true.");
  }
  if (!isLocal && !baseUrl.startsWith("https://")) fail("Remote load targets must use HTTPS.");
  if (configuredVus < 1 || configuredVus > 50) fail("K6_VUS must be between 1 and 50.");
  if (!durationSeconds || durationSeconds > 600) fail("K6_DURATION must be between 1 second and 10 minutes.");

  const response = http.post(
    `${baseUrl}/auth/v1/token?grant_type=password`,
    JSON.stringify({ email: testEmail, password: testPassword }),
    { headers: { apikey: publishableKey, "Content-Type": "application/json" } },
  );
  if (!check(response, { "test account authenticates": result => result.status === 200 })) {
    fail(`Authentication setup failed with HTTP ${response.status}.`);
  }
  return { token: response.json("access_token") };
}

export default function ({ token }) {
  const headers = { apikey: publishableKey, Authorization: `Bearer ${token}` };
  const profiles = http.get(`${baseUrl}/rest/v1/nutryza_profiles?select=user_id,updated_at&limit=1`, { headers });
  check(profiles, { "owner-scoped profile read succeeds": response => response.status === 200 });

  const entries = http.get(`${baseUrl}/rest/v1/nutryza_food_entries?select=id,updated_at&limit=50`, { headers });
  check(entries, { "owner-scoped entry read succeeds": response => response.status === 200 });
  sleep(1);
}
