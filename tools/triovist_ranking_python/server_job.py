#!/usr/bin/env python3
"""Trusted-main runner: fetch as-of observations and publish private model versions."""
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from threadpoolctl import threadpool_limits
from train import analyze_group

HERE = Path(__file__).resolve().parent
MAX_INPUT = 24 * 1024 * 1024
MAX_OUTPUT = 1_900_000
ENGINE = "ranking-python-v1-native.1"
GROUP_ID = re.compile(r"[a-f0-9]{32}\Z")


class JobError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Rpc:
    def __init__(self, base, key):
        url = urlsplit(base or '')
        if (url.scheme != 'https' or not url.hostname or not url.hostname.endswith('.supabase.co')
                or url.username or url.password or url.port is not None or url.path not in ('', '/')
                or url.query or url.fragment or not key):
            raise JobError('invalid_configuration')
        self.endpoint = 'https://' + url.hostname + '/rest/v1/rpc/triovist_listing_python_v1'
        self.headers = {'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
                        'Accept': 'application/json'}
        self.opener = build_opener(NoRedirect())

    def __call__(self, action, payload):
        body = json.dumps({'p_action': action, 'p_payload': payload}, allow_nan=False).encode()
        for attempt in range(3):
            request = Request(self.endpoint, body, self.headers, method='POST')
            try:
                with self.opener.open(request, timeout=40) as response:
                    value = response.read(MAX_INPUT + 1)
                    if len(value) > MAX_INPUT:
                        raise JobError('response_budget_exceeded')
                    result = json.loads(value)
                    if not isinstance(result, dict):
                        raise JobError('invalid_rpc_response')
                    return result
            except HTTPError as error:
                status = error.code
                error.close()
                if status not in (429, 500, 502, 503, 504):
                    raise JobError('rpc_http_' + str(status)) from None
            except (URLError, TimeoutError, OSError):
                pass
            if attempt < 2:
                time.sleep(2 ** attempt)
        raise JobError('rpc_unavailable')


def prepare(snapshot, group_id, source_at):
    if not isinstance(snapshot, dict):
        raise JobError('invalid_input')
    data = json.dumps({'snapshot': snapshot, 'group_id': group_id, 'source_at': source_at},
                      allow_nan=False).encode()
    if len(data) > MAX_INPUT:
        raise JobError('input_budget_exceeded')
    # No secrets in subprocess environment or child diagnostics.
    process = subprocess.run(['node', str(HERE / 'prepare.mjs')], input=data,
                             capture_output=True, timeout=40, check=False,
                             env={'PATH': os.environ.get('PATH', os.defpath), 'TZ': 'UTC'})
    if process.returncode or len(process.stdout) > MAX_INPUT:
        raise JobError('preparation_failed')
    group = json.loads(process.stdout)
    if group.get('group_id') != group_id or not isinstance(group.get('observations'), list):
        raise JobError('invalid_preparation_result')
    return group


def execute(rpc):
    manifest = rpc('manifest', {'engine': ENGINE})
    run_id, source_at, groups = (manifest.get(key) for key in ('run_id', 'source_at', 'groups'))
    if run_id is None or not isinstance(source_at, str) or not isinstance(groups, list) or len(groups) > 400 or not 1 <= manifest.get('total', 0) <= 400:
        raise JobError('invalid_manifest')
    ids = [row.get('group_id') if isinstance(row, dict) else None for row in groups]
    if any(not isinstance(gid, str) or not GROUP_ID.fullmatch(gid) for gid in ids) or len(set(ids)) != len(ids):
        raise JobError('invalid_manifest_groups')
    succeeded = 0
    failed = 0
    with threadpool_limits(limits=1):
        for ordinal, gid in enumerate(ids, 1):
            try:
                entry = rpc('input', {'run_id': run_id, 'group_id': gid})
                if entry.get('source_at') != source_at:
                    raise JobError('source_cutoff_mismatch')
                group = prepare(entry.get('snapshot'), gid, source_at)
                prior = entry.get('previous')
                if isinstance(prior, dict):
                    group['previous'] = prior
                result = analyze_group(group)
                if result.get('group_id') != gid or len(json.dumps(result, allow_nan=False).encode()) > MAX_OUTPUT:
                    raise JobError('result_budget_or_group')
                published = rpc('publish', {'run_id': run_id, 'source_at': source_at, 'group_id': gid, 'result': result})
                if published.get('status') not in ('saved', 'unchanged'):
                    raise JobError('publish_unconfirmed')
                succeeded += 1
            except Exception as error:
                failed += 1
                # Error messages from requests, parser input or model libraries may expose data.
                code = str(error) if isinstance(error, JobError) else 'analysis_failed'
                print(f'Group {ordinal}: {code}', flush=True)
            if ordinal % 20 == 0:
                print(f'Progress {ordinal}/{len(groups)}; saved {succeeded}; failed {failed}', flush=True)
    outcome = rpc('finish', {'run_id': run_id})
    print(f'Python model batch: attempted {len(groups)}; saved {succeeded}; failed {failed}', flush=True)
    if failed:
        raise JobError('incomplete_batch')
    if outcome.get('status') != 'completed' or outcome.get('saved') != manifest['total'] or outcome.get('total') != manifest['total']:
        raise JobError('finish_incomplete')


def main():
    try:
        execute(Rpc(os.environ.get('SUPABASE_URL'), os.environ.get('SUPABASE_KEY')))
    except Exception as error:
        print('Python worker failed: ' + (str(error) if isinstance(error, JobError) else 'worker_failed'), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
