import http from "k6/http";
import { check, sleep, fail } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const baseUrl = (__ENV.BASE_URL || "https://cueops-testing-production.up.railway.app").replace(/\/+$/, "");
const email = __ENV.CUEOPS_CLUB_EMAIL || "";
const password = __ENV.CUEOPS_CLUB_PASSWORD || "";
const resultsFile = __ENV.RESULTS_FILE || "qa/phase8/results/8b2_peak_load_summary.json";

const endpointSuccesses = new Counter("cueops_endpoint_successes");
const endpointFailures = new Counter("cueops_endpoint_failures");
const endpointLatency = new Trend("cueops_endpoint_latency", true);
const endpointFailureRate = new Rate("cueops_endpoint_failure_rate");

export const options = {
  scenarios: {
    peak_load: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: [
        { duration: "30s", target: 5 },
        { duration: "60s", target: 10 },
        { duration: "60s", target: 15 },
        { duration: "60s", target: 20 },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "15s",
      gracefulStop: "30s",
    },
  },
  thresholds: {
    http_req_failed: [
      { threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "30s" },
    ],
    http_req_duration: [
      { threshold: "p(95)<2000", abortOnFail: true, delayAbortEval: "60s" },
    ],
    checks: ["rate>0.99"],
    cueops_endpoint_failure_rate: [
      { threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "30s" },
    ],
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
    fail("Missing credentials. Start this test with run_8b2_peak_load.ps1.");
  }

  const login = http.post(
    `${baseUrl}/api/auth/club-login`,
    JSON.stringify({ email, password }),
    {
      headers: { "Content-Type": "application/json" },
      tags: { name: "POST /api/auth/club-login" },
      timeout: "30s",
    }
  );

  const valid = check(login, {
    "club login returns HTTP 200": (r) => r.status === 200,
    "club login returns access token": (r) => {
      try { return Boolean(r.json("access_token")); } catch (_) { return false; }
    },
  });

  if (!valid) {
    fail(`Club login failed with HTTP ${login.status}. No load test was started.`);
  }

  return { token: login.json("access_token") };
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

    if (ok) endpointSuccesses.add(1, { endpoint: path });
    else endpointFailures.add(1, { endpoint: path });

    sleep(1);
  }
}

export function handleSummary(data) {
  const metrics = data.metrics || {};
  const duration = metrics.http_req_duration && metrics.http_req_duration.values;
  const failed = metrics.http_req_failed && metrics.http_req_failed.values;
  const checks = metrics.checks && metrics.checks.values;
  const requests = metrics.http_reqs && metrics.http_reqs.values;

  const report = {
    test: "8B-2 Peak Load",
    target: baseUrl,
    generated_at_utc: new Date().toISOString(),
    requests: requests ? requests.count : 0,
    request_rate_per_second: requests ? requests.rate : null,
    failure_rate: failed ? failed.rate : null,
    checks_passed: checks ? checks.passes : 0,
    checks_failed: checks ? checks.fails : 0,
    http_duration_ms: duration ? {
      average: duration.avg,
      median: duration.med,
      p90: duration["p(90)"],
      p95: duration["p(95)"],
      p99: duration["p(99)"],
      max: duration.max,
    } : null,
    metrics: metrics,
  };

  return {
    [resultsFile]: JSON.stringify(report, null, 2),
    stdout: [
      "",
      "CUEOPS PHASE 8B-2 - PEAK LOAD TEST",
      `HTTP requests: ${report.requests}`,
      `Request rate: ${report.request_rate_per_second === null ? "n/a" : report.request_rate_per_second.toFixed(2) + " req/s"}`,
      `Failure rate: ${report.failure_rate === null ? "n/a" : (report.failure_rate * 100).toFixed(2) + "%"}`,
      `Checks passed: ${report.checks_passed}`,
      `Checks failed: ${report.checks_failed}`,
      `Average latency: ${duration ? duration.avg.toFixed(2) + " ms" : "n/a"}`,
      `P95 latency: ${duration ? duration["p(95)"].toFixed(2) + " ms" : "n/a"}`,
      `P99 latency: ${duration ? duration["p(99)"].toFixed(2) + " ms" : "n/a"}`,
      "",
    ].join("\n"),
  };
}
