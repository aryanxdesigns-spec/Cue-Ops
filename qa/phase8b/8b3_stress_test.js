import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'https://cueops-testing-production.up.railway.app').replace(/\/$/, '');
const TOKEN = __ENV.CUEOPS_TOKEN;
if (!TOKEN) {
  throw new Error('Missing CUEOPS_TOKEN. Run through run_8b3_stress_test.ps1.');
}

const endpointFailures = new Rate('cueops_endpoint_failure_rate');
const endpointSuccesses = new Counter('cueops_endpoint_successes');

export const options = {
  scenarios: {
    stress_test: {
      executor: 'ramping-vus',
      startVUs: 5,
      stages: [
        { duration: '30s', target: 20 },
        { duration: '45s', target: 25 },
        { duration: '45s', target: 30 },
        { duration: '45s', target: 40 },
        { duration: '45s', target: 50 },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '15s',
    },
  },
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '20s' }],
    http_req_duration: [{ threshold: 'p(95)<2000', abortOnFail: true, delayAbortEval: '30s' }],
    checks: ['rate>0.99'],
    cueops_endpoint_failure_rate: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const endpoints = [
  '/api/auth/me',
  '/api/club/me',
  '/api/dashboard/stats',
  '/api/dashboard/charts',
  '/api/dashboard/recent',
  '/api/tables',
  '/api/sessions/active',
  '/api/memberships',
  '/api/ps5-bookings',
  '/api/credit/overview',
  '/api/reports',
];

export default function () {
  const endpoint = endpoints[(__VU + __ITER) % endpoints.length];
  const response = http.get(`${BASE_URL}${endpoint}`, {
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' },
    tags: { endpoint },
    timeout: '15s',
  });

  const ok = check(response, {
    [`${endpoint} returns HTTP 200`]: (r) => r.status === 200,
  });
  endpointFailures.add(!ok);
  if (ok) endpointSuccesses.add(1);
  sleep(1);
}

export function handleSummary(data) {
  const m = data.metrics || {};
  const get = (name, key) => m[name] && m[name].values ? m[name].values[key] : null;
  const summary = {
    test: 'CueOps Phase 8B-3 Stress Test',
    target: BASE_URL,
    generated_at_utc: new Date().toISOString(),
    http_requests: get('http_reqs', 'count'),
    requests_per_second: get('http_reqs', 'rate'),
    failure_rate: get('http_req_failed', 'rate'),
    checks_pass_rate: get('checks', 'rate'),
    endpoint_successes: get('cueops_endpoint_successes', 'count'),
    endpoint_failure_rate: get('cueops_endpoint_failure_rate', 'rate'),
    latency_ms: {
      average: get('http_req_duration', 'avg'),
      median: get('http_req_duration', 'med'),
      p90: get('http_req_duration', 'p(90)'),
      p95: get('http_req_duration', 'p(95)'),
      p99: get('http_req_duration', 'p(99)'),
      max: get('http_req_duration', 'max'),
    },
    full_metrics: data,
  };
  return {
    stdout: `\nCUEOPS PHASE 8B-3 - STRESS TEST\nHTTP requests: ${summary.http_requests}\nRequest rate: ${Number(summary.requests_per_second || 0).toFixed(2)} req/s\nFailure rate: ${(100 * (summary.failure_rate || 0)).toFixed(2)}%\nChecks pass rate: ${(100 * (summary.checks_pass_rate || 0)).toFixed(2)}%\nAverage latency: ${Number(summary.latency_ms.average || 0).toFixed(2)} ms\nP95 latency: ${Number(summary.latency_ms.p95 || 0).toFixed(2)} ms\nP99 latency: ${Number(summary.latency_ms.p99 || 0).toFixed(2)} ms\n`,
    [`${__ENV.RESULT_FILE}`]: JSON.stringify(summary, null, 2),
  };
}
