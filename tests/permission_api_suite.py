"""Black-box permission integration checks for CueOps local and QA APIs.

Uses only Python's standard library. It never creates, edits, or deletes records.
"""
from __future__ import annotations
import json, os, urllib.error, urllib.request
from dataclasses import dataclass
from typing import Any

class CheckFailure(AssertionError):
    pass

@dataclass
class Response:
    status: int
    body: Any

class Api:
    def __init__(self, base_url: str, token: str | None = None):
        self.base_url = base_url.rstrip('/')
        self.token = token

    def request(self, method: str, path: str, payload: dict | None = None) -> Response:
        data = None if payload is None else json.dumps(payload).encode()
        headers = {'Accept': 'application/json'}
        if data is not None:
            headers['Content-Type'] = 'application/json'
        if self.token:
            headers['Authorization'] = f'Bearer {self.token}'
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20) as response:
                raw = response.read()
                status = response.status
        except urllib.error.HTTPError as exc:
            raw, status = exc.read(), exc.code
        except Exception as exc:
            raise CheckFailure(f'{method} {path}: request failed: {exc}') from exc
        try:
            body = json.loads(raw.decode()) if raw else None
        except Exception:
            body = raw.decode(errors='replace')
        return Response(status, body)

    def login(self, email: str, password: str) -> 'Api':
        response = self.request('POST', '/api/auth/login', {'email': email, 'password': password})
        if response.status != 200 or not isinstance(response.body, dict):
            raise CheckFailure(f'Login failed for {email}: HTTP {response.status}: {response.body}')
        token = response.body.get('access_token')
        if not token:
            raise CheckFailure(f'Login response for {email} did not contain access_token')
        return Api(self.base_url, token)


def expect(label: str, response: Response, allowed: set[int]):
    if response.status not in allowed:
        raise CheckFailure(f'{label}: expected HTTP {sorted(allowed)}, got {response.status}: {response.body}')
    print(f'  PASS {label} -> HTTP {response.status}')


def env_required(key: str) -> str:
    value = os.getenv(key, '').strip()
    if not value:
        raise CheckFailure(f'Missing {key}. Fill the target .env.test file; see .env.test.example.')
    return value


def run_target(target: str):
    prefix = f'CUEOPS_{target.upper()}_'
    base_url = env_required(prefix + 'BASE_URL')
    if target == 'qa':
        if os.getenv('SAAS_QA_MODE') != '1':
            raise CheckFailure('QA blocked: set SAAS_QA_MODE=1 in .env.test.qa')
        if os.getenv('SAAS_QA_CLUSTER_CONFIRMATION') != 'I_CREATED_A_SEPARATE_QA_CLUSTER':
            raise CheckFailure('QA blocked: set SAAS_QA_CLUSTER_CONFIRMATION=I_CREATED_A_SEPARATE_QA_CLUSTER')
        if os.getenv(prefix + 'ALLOW_DESTRUCTIVE_TESTS', '0') != '0':
            raise CheckFailure('This suite is read-only. ALLOW_DESTRUCTIVE_TESTS must remain 0.')

    anonymous = Api(base_url)
    # A protected endpoint must reject anonymous callers.
    expect('anonymous cannot read Happy Hours', anonymous.request('GET', '/api/happy-hours'), {401, 403})
    expect('anonymous cannot read Live TV', anonymous.request('GET', '/api/live-tv'), {401, 403})

    def account(role: str) -> Api:
        email = env_required(prefix + role.upper() + '_EMAIL')
        password = env_required(prefix + role.upper() + '_PASSWORD')
        return anonymous.login(email, password)

    owner = account('owner')
    full = account('full_staff')
    viewer = account('view_only_staff')
    none = account('no_access_staff')

    # Owner/admin bypass must be effective.
    for path in ('/api/happy-hours', '/api/happy-hours/options', '/api/live-tv', '/api/live-tv/options'):
        expect(f'owner GET {path}', owner.request('GET', path), {200})

    # Staff with both module-view permissions can read, but cannot mutate.
    for path in ('/api/happy-hours', '/api/happy-hours/options', '/api/live-tv', '/api/live-tv/options'):
        expect(f'view-only GET {path}', viewer.request('GET', path), {200})

    hh_body = {
        'name': 'AUTOMATED_PERMISSION_PROBE', 'game_ids': ['__missing_permission_probe_game__'],
        'discount_type': 'percent', 'discount_value': 10, 'weekdays': [0],
        'start_time': '14:00', 'end_time': '15:00', 'is_active': False,
    }
    tv_body = {
        'name': 'AUTOMATED_PERMISSION_PROBE', 'games': ['snooker'],
        'table_ids': ['__missing_permission_probe_table__'],
        'display': {'available_tables': True}, 'session_fields': {'table_name': True},
    }
    # View-only staff must be denied before any DB mutation.
    expect('view-only cannot create Happy Hours', viewer.request('POST', '/api/happy-hours', hh_body), {403})
    expect('view-only cannot edit Happy Hours', viewer.request('PUT', '/api/happy-hours/__permission_probe__', hh_body), {403})
    expect('view-only cannot delete Happy Hours', viewer.request('DELETE', '/api/happy-hours/__permission_probe__'), {403})
    expect('view-only cannot create Live TV', viewer.request('POST', '/api/live-tv', tv_body), {403})
    expect('view-only cannot edit Live TV', viewer.request('PUT', '/api/live-tv/__permission_probe__', tv_body), {403})
    expect('view-only cannot delete Live TV', viewer.request('DELETE', '/api/live-tv/__permission_probe__'), {403})
    expect('view-only cannot rotate Live TV link', viewer.request('POST', '/api/live-tv/__permission_probe__/rotate-link'), {403})

    # No-access staff cannot even read either module.
    for path in ('/api/happy-hours', '/api/happy-hours/options', '/api/live-tv', '/api/live-tv/options'):
        expect(f'no-access GET {path}', none.request('GET', path), {403})
    for label, response in [
        ('no-access create Happy Hours', none.request('POST', '/api/happy-hours', hh_body)),
        ('no-access create Live TV', none.request('POST', '/api/live-tv', tv_body)),
    ]:
        expect(label, response, {403})

    # Full staff must pass each action permission check. Deliberately use invalid
    # game/table IDs or nonexistent record IDs so the request cannot create/change data.
    expect('full staff Happy Hours create permission reached', full.request('POST', '/api/happy-hours', hh_body), {400})
    expect('full staff Happy Hours edit permission reached', full.request('PUT', '/api/happy-hours/__permission_probe__', hh_body), {404})
    expect('full staff Happy Hours delete permission reached', full.request('DELETE', '/api/happy-hours/__permission_probe__'), {404})
    expect('full staff Live TV create permission reached', full.request('POST', '/api/live-tv', tv_body), {400})
    expect('full staff Live TV edit permission reached', full.request('PUT', '/api/live-tv/__permission_probe__', tv_body), {404})
    expect('full staff Live TV delete permission reached', full.request('DELETE', '/api/live-tv/__permission_probe__'), {404})
    expect('full staff Live TV rotate permission reached', full.request('POST', '/api/live-tv/__permission_probe__/rotate-link'), {404})

    print(f'\n{target.upper()} permission API checks passed.')


def main():
    import argparse
    parser = argparse.ArgumentParser(description='Run CueOps permission checks against local, QA, or both.')
    parser.add_argument('--target', choices=['local', 'qa', 'both'], default='both')
    args = parser.parse_args()
    targets = ['local', 'qa'] if args.target == 'both' else [args.target]
    failures = []
    for target in targets:
        print(f'\n=== CueOps {target.upper()} permission checks ===')
        # Load target env file without an external dotenv dependency.
        env_file = os.path.join(os.path.dirname(__file__), f'.env.test.{target}')
        if os.path.exists(env_file):
            for line in open(env_file, encoding='utf-8'):
                line = line.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                key, value = line.split('=', 1)
                os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))
        try:
            run_target(target)
        except Exception as exc:
            failures.append((target, str(exc)))
            print(f'\nFAIL {target.upper()}: {exc}')
    if failures:
        print('\nPermission test run failed:')
        for target, message in failures:
            print(f'- {target}: {message}')
        raise SystemExit(1)
    print('\nAll requested CueOps permission environments passed.')

if __name__ == '__main__':
    main()
