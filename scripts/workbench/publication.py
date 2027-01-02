"""Read-only public npm evidence for failed stable GitHub release runs."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPSConnection, HTTPException
import json
import re
import time

from release_debt import _api, _inventory


_STABLE = re.compile(r'v?((?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2})')
_PACKAGE = re.compile(r'@lando/[a-z0-9][a-z0-9._-]*')
_LIMIT = 4 * 1024 * 1024
_ERRORS = (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError, RecursionError)


def _registry(name, deadline):
    # Direct anonymous HTTPS: no npm config, proxy credentials or redirects.
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return None
    conn = HTTPSConnection('registry.npmjs.org', timeout=min(4, remaining))
    try:
        conn.request('GET', '/' + name.replace('/', '%2f'),
                     headers={'Accept': 'application/vnd.npm.install-v1+json'})
        response = conn.getresponse()
        if response.status != 200:
            return None  # Even a 404 cannot distinguish a hidden package.
        body = response.read(_LIMIT + 1)
        if len(body) <= _LIMIT and response.length in (None, 0):
            return json.loads(body)
    finally:
        conn.close()


def _compare(result, data):
    name, version = result['name'], result['version']
    if not data or data.get('name') != name or 'error' in data:
        return
    versions = data.get('versions')
    if not isinstance(versions, dict) or not versions:
        return

    def matches(v):
        entry = versions.get(v)
        return isinstance(entry, dict) and entry.get('name') == name and entry.get('version') == v

    tags = data.get('dist-tags')
    latest = tags.get('latest') if isinstance(tags, dict) else None
    if isinstance(latest, str) and latest and matches(latest):
        result['latest'] = latest
    if matches(version):
        result['status'] = 'published'
    elif (version not in versions and result['latest'] and all(matches(v) for v in versions)
          and all(isinstance(v, str) and v in versions for v in tags.values())):
        # Only infer absence from a coherent public package version index.
        result['status'] = 'missing'


def enrich(repos):
    """Mutate collect.py rows in place; never infer package names from repo names."""
    pending = []
    for row in repos:
        if (row.get('health') or {}).get('releaseFailure') is not True:
            continue
        tag = (row.get('release') or {}).get('tag')
        match = _STABLE.fullmatch(tag) if isinstance(tag, str) else None
        row['publication'] = dict(name='', version=match[1] if match else '', status='unknown', latest=None)
        if (match and row.get('visibility', 'PUBLIC') == 'PUBLIC' and not row.get('isPrivate')
                and not row.get('private') and re.fullmatch(r'[A-Za-z0-9_.-]+', row.get('name') or '')):
            pending.append(row)
    if not pending:
        return

    deadline = time.monotonic() + 10
    inventory = _inventory(deadline)  # Recheck public visibility and pin the stable tag's commit.

    def worker(row):
        try:
            repo = inventory[row['name']]
            release = repo['latestRelease']
            if (repo['visibility'] != 'PUBLIC' or repo['isArchived'] or not release['publishedAt']
                    or release['isDraft'] or release['isPrerelease'] or release['tagName'] != row['release']['tag']):
                return
            sha = release['tagCommit']['oid']
            if not re.fullmatch('[0-9a-f]{40}', sha):
                return
            manifest = _api(deadline, f"repos/lando/{row['name']}/contents/package.json?ref={sha}",
                            '-H', 'Accept: application/vnd.github.raw+json')
            result = row['publication']
            name = manifest['name']
            config = manifest.get('publishConfig', {})
            if (not _PACKAGE.fullmatch(name) or len(name) > 214 or manifest.get('private', False) is not False
                    or manifest['version'] != result['version'] or config.get('access', 'public') != 'public'
                    or config.get('registry', 'https://registry.npmjs.org').rstrip('/') != 'https://registry.npmjs.org'):
                return
            result['name'] = name
            _compare(result, _registry(name, deadline))
        except _ERRORS:
            pass  # Do not leak diagnostics or turn an unavailable signal into a missing release.

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(worker, pending[:12]))
