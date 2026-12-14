import http from "k6/http";
import { check, sleep, fail } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const baseUrl = (__ENV.BASE_URL || "https://cueops-testing-production.up.railway.app").replace(/\/+$/, "");
const email = __ENV.CUEOPS_CLUB_EMAIL || "";
const password = __ENV.CUEOPS_CLUB_PASSWORD || "";
const resultsFile = __ENV.RESULTS_FILE || "qa/phase8/results/8b1_controlled_load_summary.json";

const endpointFailures = new Counter("cueops_endpoint_failures");
const endpointSuccesses = new Counter("cueops_endpoint_successes");
const endpointLatency = new Trend("cueops_endpoint_latency", true);
const endpointFailureRate = new Rate("cueops_endpoint_failure_rate");

export const options = {
  scenarios: {
    controlled_load: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: [
        { duration: "30s", target: 1 },
        { duration: "30s", target: 3 },
        { duration: "60s", target: 5 },
        { duration: "15s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<2000"],
    checks: ["rate>0.99"],
    cueops_endpoint_failure_rate: ["rate<0.01"],
  },
  summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"],
};

const paths = [
  "/api/auth/me",
  "/api/club/me",
  "/api/dashboard/stats",
  "/api/dashboard/charts",
  "/api/dashboard/recent",
  "/api/tables",
  "/api/sessions/active",
  "/api/memberships",
  "/api/ps5-bookings",
  "/api/credit/overview",
  "/api/reports",
];

export function setup() {
  if (!email || !password) {
    fail("Missing credentials. Run through run_8b1_controlled_load.ps1.");
  }

  const login = http.post(
    `${baseUrl}/api/auth/club-login`,
    JSON.stringify({ email, password }),
    { headers: { "Content-Type": "application/json" }, tags: { name: "POST /api/auth/club-login" } }
  );

  const loginOk = check(login, {
    "club login returns HTTP 200": (r) => r.status === 200,
    "club login returns access token": (r) => {
      try { return Boolean(r.json("access_token")); } catch (_) { return false; }
    },
  });

  if (!loginOk) {
    fail(`Club login failed with HTTP ${login.status}. Check credentials and QA club login.`);
  }

  const token = login.json("access_token");
  return { token };
}

export default function (data) {
  const headers = { headers: { Authorization: `Bearer ${data.token}` } };

  for (const path of paths) {
    const response = http.get(`${baseUrl}${path}`, {
      ...headers,
      tags: { endpoint: path, name: `GET ${path}` },
      timeout: "30s",
    });

    const ok = check(response, {
      [`${path} returns 2xx`]: (r) => r.status >= 200 && r.status < 300,
    });

    endpointLatency.add(response.timings.duration, { endpoint: path });
    endpointFailureRate.add(!ok, { endpoint: path });

    if (ok) {
      endpointSuccesses.add(1, { endpoint: path });
    } else {
      endpointFailures.add(1, { endpoint: path });
    }

    sleep(1);
  }
}

export function handleSummary(data) {
  const output = {};
  output[resultsFile] = JSON.stringify(data, null, 2);
  output.stdout = textSummary(data, { indent: " ", enableColors: false });
  return output;
}

function textSummary(data, options) {
  const m = data.metrics || {};
  const duration = m.http_req_duration && m.http_req_duration.values;
  const failed = m.http_req_failed && m.http_req_failed.values;
  const checks = m.checks && m.checks.values;

  return [
    "",
    "CUEOPS PHASE 8B-1 - CONTROLLED LOAD TEST",
    `HTTP requests: ${m.http_reqs ? m.http_reqs.values.count : 0}`,
    `Failed request rate: ${failed ? (failed.rate * 100).toFixed(2) + "%" : "n/a"}`,
    `Checks passed: ${checks ? (checks.passes || 0) : 0}`,
    `Checks failed: ${checks ? (checks.fails || 0) : 0}`,
    `HTTP duration avg: ${duration ? duration.avg.toFixed(2) + " ms" : "n/a"}`,
    `HTTP duration p95: ${duration ? duration["p(95)"].toFixed(2) + " ms" : "n/a"}`,
    `HTTP duration p99: ${duration ? duration["p(99)"].toFixed(2) + " ms" : "n/a"}`,
    "",
  ].join("\n");
}
