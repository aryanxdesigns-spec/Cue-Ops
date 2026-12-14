import http from 'k6/http';
import { check, sleep, fail } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'https://cueops-testing-production.up.railway.app').replace(/\/$/, '');
const EMAIL = __ENV.CUEOPS_EMAIL;
const PASSWORD = __ENV.CUEOPS_PASSWORD;

if (!EMAIL || !PASSWORD) {
  throw new Error('Missing credentials. Start with run_8b3_endpoint_diagnostic.ps1.');
}

const endpoints = [
  { path: '/api/auth/me', key: 'auth_me' },
  { path: '/api/club/me', key: 'club_me' },
  { path: '/api/dashboard/stats', key: 'dashboard_stats' },
  { path: '/api/dashboard/charts', key: 'dashboard_charts' },
  { path: '/api/dashboard/recent', key: 'dashboard_recent' },
  { path: '/api/tables', key: 'tables' },
  { path: '/api/sessions/active', key: 'sessions_active' },
  { path: '/api/memberships', key: 'memberships' },
  { path: '/api/ps5-bookings', key: 'ps5_bookings' },
  { path: '/api/credit/overview', key: 'credit_overview' },
  { path: '/api/reports', key: 'reports' },
];

const endpointMetrics = {};
for (const endpoint of endpoints) {
  endpointMetrics[endpoint.key] = {
    latency: new Trend(`ep_${endpoint.key}_latency`, true),
    requests: new Counter(`ep_${endpoint.key}_requests`),
    failures: new Counter(`ep_${endpoint.key}_failures`),
  };
}

export const options = {
  scenarios: {
    endpoint_diagnostic: {
      executor: 'constant-vus',
      vus: 20,
      duration: '90s',
      gracefulStop: '15s',
    },
  },
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '15s' }],
    http_req_duration: [{ threshold: 'p(95)<3000', abortOnFail: true, delayAbortEval: '20s' }],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const login = http.post(
    `${BASE_URL}/api/auth/club-login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { name: 'POST /api/auth/club-login' },
      timeout: '30s',
    }
  );

  const valid = check(login, {
    'club login returns HTTP 200': (r) => r.status === 200,
    'club login returns access token': (r) => {
      try { return Boolean(r.json('access_token')); } catch (_) { return false; }
    },
  });

  if (!valid) fail(`Club login failed with HTTP ${login.status}. No diagnostic load started.`);
  return { token: login.json('access_token') };
}

export default function (data) {
  const endpoint = endpoints[(__VU + __ITER - 1) % endpoints.length];
  const response = http.get(`${BASE_URL}${endpoint.path}`, {
    headers: { Authorization: `Bearer ${data.token}`, Accept: 'application/json' },
    tags: { endpoint: endpoint.path, name: `GET ${endpoint.path}` },
    timeout: '15s',
  });

  const ok = check(response, {
    [`${endpoint.path} returns HTTP 200`]: (r) => r.status === 200,
  });

  const metric = endpointMetrics[endpoint.key];
  metric.latency.add(response.timings.duration);
  metric.requests.add(1);
  if (!ok) metric.failures.add(1);

  sleep(1);
}

export function handleSummary(data) {
  const metrics = data.metrics || {};
  const getValues = (name) => metrics[name] && metrics[name].values ? metrics[name].values : null;

  const rows = endpoints.map((endpoint) => {
    const latency = getValues(`ep_${endpoint.key}_latency`);
    const requests = getValues(`ep_${endpoint.key}_requests`);
    const failures = getValues(`ep_${endpoint.key}_failures`);
    const count = requests ? requests.count : 0;
    const failed = failures ? failures.count : 0;
    return {
      endpoint: endpoint.path,
      requests: count,
      failures: failed,
      failure_rate: count ? failed / count : null,
      avg_ms: latency ? latency.avg : null,
      p90_ms: latency ? latency['p(90)'] : null,
      p95_ms: latency ? latency['p(95)'] : null,
      p99_ms: latency ? latency['p(99)'] : null,
      max_ms: latency ? latency.max : null,
    };
  });

  const overall = {
    http_requests: metrics.http_reqs?.values?.count ?? null,
    request_rate: metrics.http_reqs?.values?.rate ?? null,
    http_failure_rate: metrics.http_req_failed?.values?.rate ?? null,
    checks_pass_rate: metrics.checks?.values?.rate ?? null,
    latency_ms: metrics.http_req_duration?.values ?? null,
  };

  const lines = rows.map((r) =>
    `${r.endpoint.padEnd(28)} requests=${String(r.requests).padEnd(5)} failures=${String(r.failures).padEnd(4)} avg=${r.avg_ms == null ? 'n/a' : r.avg_ms.toFixed(1)}ms p95=${r.p95_ms == null ? 'n/a' : r.p95_ms.toFixed(1)}ms p99=${r.p99_ms == null ? 'n/a' : r.p99_ms.toFixed(1)}ms max=${r.max_ms == null ? 'n/a' : r.max_ms.toFixed(1)}ms`
  );

  const report = {
    test: 'CueOps Phase 8B-3 Endpoint Diagnostic (per-endpoint metrics fix)',
    target: BASE_URL,
    generated_at_utc: new Date().toISOString(),
    configured_vus: 20,
    configured_duration: '90s',
    overall,
    endpoints: rows,
    full_metrics: data,
  };

  return {
    stdout: `\nCUEOPS 8B-3 ENDPOINT DIAGNOSTIC\n20 VUs for 90 seconds\n\n${lines.join('\n')}\n\nOverall requests: ${overall.http_requests}\nOverall HTTP failure rate: ${overall.http_failure_rate}\nOverall P95: ${overall.latency_ms?.['p(95)'] ?? 'n/a'} ms\n`,
    [__ENV.RESULT_FILE]: JSON.stringify(report, null, 2),
  };
}
