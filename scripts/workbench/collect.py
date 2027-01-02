#!/usr/bin/env python3
"""Refresh public Lando metadata in WORKBENCH_FILE (default: adjacent data.json). Requires an authenticated gh CLI."""

import argparse
import json
from release_debt import enrich
from publication import enrich as verify_publications
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

DEFAULT_OUTPUT = Path(__file__).resolve().with_name('data.json')
PAGE = 'totalCount pageInfo { hasNextPage endCursor }'
HISTORY = 20
MAINTAINERS = {'OWNER', 'MEMBER', 'COLLABORATOR'}
AUTHOR = 'author { __typename login } authorAssociation'
COMMON = f'''number title {AUTHOR} createdAt updatedAt url
    labels(first:100) {{ nodes {{ name }} }}
    comments(last:{HISTORY}) {{ totalCount nodes {{ {AUTHOR} createdAt }} }}'''
FIELDS = {
    'issues': COMMON,
    'pullRequests': COMMON + f''' isDraft reviewDecision
        reviews(last:{HISTORY}, states:[APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) {{
            totalCount nodes {{ {AUTHOR} submittedAt }}
        }}''' + '''
        commits(last:1) { nodes { commit { statusCheckRollup { state } } } }''',
}


def connection(kind, size, after='null'):
    return f'''{kind}(states:OPEN, first:{size}, after:{after},
        orderBy:{{field:CREATED_AT,direction:DESC}}) {{
        {PAGE} nodes {{ {FIELDS[kind]} }} }}'''


def release_connection(size, after='null'):
    return f'''releases(first:{size}, after:{after}, orderBy:{{field:CREATED_AT,direction:DESC}}) {{
        {PAGE} nodes {{ tagName publishedAt url isDraft }} }}'''


REPOS = '''query($after:String) {
  organization(login:"lando") {
    repositories(first:12, after:$after, privacy:PUBLIC, isArchived:false,
                 orderBy:{field:NAME,direction:DESC}) {
      ''' + PAGE + ''' nodes {
        name visibility isArchived stargazerCount pushedAt description primaryLanguage { name }
        defaultBranchRef { name target { oid ... on Commit { statusCheckRollup { state } } } }
        latestRelease { tagName publishedAt url isDraft }
        ''' + release_connection(5) + connection('issues', 20) + connection('pullRequests', 9) + '''
      }
    }
  }
}'''


def graphql(query, **variables):
    # Keep gh diagnostics (which can contain account information) out of the feed.
    cmd = ['gh', 'api', 'graphql', '--hostname', 'github.com', '-f', 'query=' + query]
    for key, value in variables.items():
        if value is not None:
            cmd.extend(['-f', f'{key}={value}'])
    for attempt in range(3):
        try:
            result = subprocess.run(cmd, capture_output=True, timeout=40)
            try:
                body = json.loads(result.stdout)
            except ValueError:
                body = {}
            if not result.returncode and body.get('data') and not body.get('errors'):
                return body['data']['organization']
            diagnostic = (result.stderr + result.stdout).lower()
            if any(s in diagnostic for s in (b'rate limit', b'rate_limited', b'http 429')):
                raise RuntimeError('GitHub rate limit reached; retry after the limit resets.')
            if b'http 401' in diagnostic or b'gh auth login' in diagnostic:
                raise RuntimeError('GitHub authentication required; check gh auth status.')
        except subprocess.TimeoutExpired:
            pass
        if attempt < 2:
            time.sleep(2 ** (attempt + 1))
    raise RuntimeError('GitHub GraphQL request failed after three attempts.')


def next_cursor(page, previous):
    info = page['pageInfo']
    if not info['hasNextPage']:
        return None
    cursor = info['endCursor']
    if not cursor or cursor == previous:
        raise RuntimeError('Invalid GitHub pagination cursor.')
    return cursor


def check_public(repo):
    if repo['visibility'] != 'PUBLIC' or repo['isArchived']:
        raise RuntimeError('Repository visibility or archive status changed; retry refresh.')


def rollup(commit):
    return ((commit or {}).get('statusCheckRollup') or {}).get('state') or 'UNKNOWN'


def is_bot(actor):
    return actor.get('__typename') == 'Bot' or (actor.get('login') or '').lower().endswith('[bot]')


def activity(raw, is_pr):
    author = raw['author'] or {}
    login = author.get('login')
    bot = is_bot(author)
    latest = dict(lastHuman=None, lastMaintainer=None,
                  lastContributor=raw['createdAt'] if login and not bot else None)
    # Don't use creation (or the other stream) as a fallback if a newer event
    # could be missing. GitHub returns the tail of each connection oldest first.
    uncertain = {}

    def missing(fields, until=None):
        for field in fields:
            # None means the missing event has no known upper time bound.
            previous = uncertain.get(field, '')
            uncertain[field] = None if previous is None or until is None else max(previous, until)

    def record(field, stamp):
        if stamp:
            latest[field] = max(latest[field] or '', stamp)
        else:
            missing([field])

    responded = False
    streams = ['comments', 'reviews'] if is_pr else ['comments']
    for stream in streams:
        comments = stream == 'comments'
        date = 'createdAt' if comments else 'submittedAt'
        fields = set(latest) if comments else {'lastHuman', 'lastMaintainer'}
        page = raw.get(stream) or {}
        nodes = page.get('nodes') or []
        if len(nodes) != page.get('totalCount'):
            missing(fields, (nodes[0] or {}).get(date) if nodes else None)
        for event in nodes:
            event = event or {}
            actor = event.get('author') or {}
            if is_bot(actor):
                continue
            stamp = event.get(date)
            association = event.get('authorAssociation')
            if not actor.get('login') or not login:
                # Even a deleted actor may have a known non-maintainer role.
                possible = fields if not association or association in MAINTAINERS else fields - {'lastMaintainer'}
                missing(possible, stamp)
                continue
            own = actor['login'].casefold() == login.casefold()
            if not own:
                record('lastHuman', stamp)
                if not association:
                    missing(fields - {'lastHuman'}, stamp)
                    continue
                if association in MAINTAINERS:
                    responded = True
                    record('lastMaintainer', stamp)
                    continue
            if comments:
                record('lastContributor', stamp)

    for field, until in uncertain.items():
        if until is None or until > (latest[field] or ''):
            latest[field] = None
    labels = (raw.get('labels') or {}).get('nodes') or []
    return dict(labels=[label['name'] for label in labels if label],
                bot=bot, authorMaintainer=not bot and raw['authorAssociation'] in MAINTAINERS,
                maintainer=True if responded else (None if 'lastMaintainer' in uncertain else False),
                **latest)


def item_rows(name, kind, page):
    for raw in page['nodes']:
        item = {key: raw[key] for key in ('number', 'title', 'createdAt', 'updatedAt', 'url')}
        item.update(repo=name, author=(raw['author'] or {}).get('login') or 'ghost')
        item.update(activity(raw, kind == 'pullRequests'))
        item['comments'] = raw['comments']['totalCount']
        if kind == 'pullRequests':
            item['reviewCount'] = raw['reviews']['totalCount']
            commits = raw['commits']['nodes']
            item.update(draft=raw['isDraft'], review=raw['reviewDecision'] or 'NONE',
                        ci=rollup(commits[-1]['commit'] if commits else None))
        yield item


class ListChanged(RuntimeError):
    """The list changed while its pages were being traversed."""


def backlog(name, kind, expected, after, initial_numbers):
    # Workers receive immutable inputs and never touch the streamed lists.
    query = '''query($name:String!, $after:String!) {
      organization(login:"lando") { repository(name:$name) { name visibility isArchived
      ''' + connection(kind, 100 if kind == 'issues' else 25, '$after') + ' } } }'
    rows = []
    numbers = set(initial_numbers)
    while after:
        current = graphql(query, name=name, after=after)['repository']
        check_public(current)
        page = current[kind]
        if current['name'] != name:
            raise RuntimeError('Repository identity changed; retry refresh.')
        if page['totalCount'] != expected:
            raise ListChanged('Item count changed; retry refresh.')
        for row in item_rows(name, kind, page):
            if row['number'] in numbers:
                raise ListChanged(f'Duplicate {kind} during pagination for {name}; retry refresh.')
            numbers.add(row['number'])
            rows.append(row)
        after = next_cursor(page, after)
    if len(numbers) != expected:
        raise ListChanged(f'Incomplete {kind} pagination for {name}; retry refresh.')
    return rows


def reload_list(name, kind):
    # A new PR/issue or a closure can invalidate a cursor. Refetch just this
    # list once, replacing its head too; never mix two sets of numbered pages.
    query = '''query($name:String!) {
      organization(login:"lando") { repository(name:$name) { name visibility isArchived
      ''' + connection(kind, 100 if kind == 'issues' else 25) + ' } } }'
    repo = graphql(query, name=name)['repository']
    check_public(repo)
    if repo['name'] != name:
        raise RuntimeError('Repository identity changed; retry refresh.')
    page = repo[kind]
    numbers = {x['number'] for x in page['nodes']}
    if len(numbers) != len(page['nodes']):
        raise ListChanged('Duplicate items after retry.')
    return list(item_rows(name, kind, page)) + backlog(
        name, kind, page['totalCount'], next_cursor(page, None), numbers)


def read_tail(name, kind, expected, after, numbers):
    try:
        return False, backlog(name, kind, expected, after, numbers)
    except ListChanged:
        return True, reload_list(name, kind)


def repository_pages():
    after = expected = None
    seen = set()
    while True:
        page = graphql(REPOS, after=after)['repositories']
        if expected is None:
            expected = page['totalCount']
        if expected != page['totalCount']:
            raise RuntimeError('Repository count changed during pagination; retry refresh.')
        after = next_cursor(page, after)
        for repo in page['nodes']:
            check_public(repo)
            if repo['name'] in seen:
                raise RuntimeError('Duplicate repository during pagination; retry refresh.')
            seen.add(repo['name'])
        if not expected or len(seen) > expected or (not after and len(seen) != expected):
            raise RuntimeError('Incomplete repository pagination; retry refresh.')
        yield expected, page['nodes']
        if not after:
            break


def recent_releases(repo):
    # Match the detail view's creation order, including published prereleases.
    # Authorized users can see drafts; never expose them or let them displace a release.
    page = repo['releases']
    after = None
    releases = []
    while True:
        for release in page['nodes']:
            if not release['isDraft'] and release['publishedAt']:
                releases.append({key: release[key] for key in ('tagName', 'publishedAt', 'url')})
                if len(releases) == 5:
                    return releases
        after = next_cursor(page, after)
        if not after:
            return releases
        query = '''query($name:String!, $after:String!) {
          organization(login:"lando") { repository(name:$name) { name visibility isArchived
          ''' + release_connection(20, '$after') + ' } } }'
        current = graphql(query, name=repo['name'], after=after)['repository']
        check_public(current)
        if current['name'] != repo['name']:
            raise RuntimeError('Repository identity changed; retry refresh.')
        page = current['releases']


def summary(repo):
    release = repo['latestRelease']
    published = None
    if release and not release['isDraft'] and release['publishedAt']:
        published = dict(tag=release['tagName'], date=release['publishedAt'], url=release['url'])
    branch = repo['defaultBranchRef'] or {}
    target = branch.get('target') or {}
    return dict(name=repo['name'], stars=repo['stargazerCount'], pushedAt=repo['pushedAt'],
                issues=repo['issues']['totalCount'], prs=repo['pullRequests']['totalCount'],
                defaultBranch=branch.get('name') or '', defaultHead=target.get('oid') or '',
                description=repo['description'], language=(repo['primaryLanguage'] or {}).get('name'),
                ci=rollup(target), release=published, releases=recent_releases(repo))


def collect(stream=False):
    repos, pulls, issues = [], [], []

    def emit(stage):
        if stream:
            event = dict(stage=stage, total=total, repos=repos, pulls=pulls, issues=issues)
            print(json.dumps(event, separators=(',', ':')), flush=True)

    pending = []
    with ThreadPoolExecutor(max_workers=3) as workers:
        for total, page in repository_pages():
            for repo in page:
                repos.append(summary(repo))
                for kind, rows in (('pullRequests', pulls), ('issues', issues)):
                    first = repo[kind]
                    expected = first['totalCount']
                    after = next_cursor(first, None)
                    numbers = frozenset(raw['number'] for raw in first['nodes'])
                    if (len(numbers) != len(first['nodes']) or len(numbers) > expected
                            or (not after and len(numbers) != expected)):
                        raise RuntimeError(f'Invalid {kind} page for {repo["name"]}; retry refresh.')
                    rows.extend(item_rows(repo['name'], kind, first))
                    if after:
                        future = workers.submit(read_tail, repo['name'], kind, expected, after, numbers)
                        pending.append((rows, future, repos[-1], kind))
            emit('activity')
        if any(not future.done() for _, future, _, _ in pending):
            emit('backlog')
        for rows, future, repo, kind in pending:
            replace, extra = future.result()
            if replace:
                rows[:] = [x for x in rows if x['repo'] != repo['name']]
                repo['issues' if kind == 'issues' else 'prs'] = len(extra)
            rows.extend(extra)

    repos.reverse()  # Preserve ascending GitHub repository order in the snapshot.
    for rows in (pulls, issues):
        rows.sort(key=lambda row: row['updatedAt'], reverse=True)
    emit('releases')
    enrich(repos)
    if not any(r['debt']['status'] == 'ok' for r in repos):
        raise RuntimeError('No verified comparisons; keeping previous snapshot.')
    emit('publication')
    verify_publications(repos)
    verified = sum(r['debt']['status'] == 'ok' for r in repos)
    absent = sum(r['debt']['status'] == 'none' for r in repos)
    unresolved = len(repos) - verified - absent
    return dict(updatedAt=datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                repos=repos, pulls=pulls, issues=issues,
                notes=[f'{verified} verified release comparisons · {absent} without a stable release · {unresolved} unknown. Public, non-archived repositories only.',
                       'Release debt compares stable tags to verified release branches. Excludes merges and generated deploy/release commits. Docs, maintenance and likely fixes are classified by commit subject.',
                       'Workflow history samples up to 20 recent runs each for release and default-branch push events over 90 days. For failed release runs, npm checks use the public package manifest at the latest release tag. A failed run does not prove a package failed to publish.',
                       f'Activity uses the last {HISTORY} comments and {HISTORY} submitted reviews per item. Unknown means a maintainer reply could not be ruled out.',
                       'CI shows GitHub’s status rollup for the default branch or PR head; UNKNOWN means no rollup was available.'])


def save(data):
    output = Path(os.environ.get('WORKBENCH_FILE') or DEFAULT_OUTPUT)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=output.parent,
                                     prefix='.data-', delete=False) as tmp:
        path = Path(tmp.name)
        try:
            json.dump(data, tmp, ensure_ascii=False, separators=(',', ':'))
            tmp.write('\n')
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            os.replace(path, output)
        finally:
            path.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stream', action='store_true', help='emit NDJSON progress on stdout')
    args = parser.parse_args(argv)
    try:
        snapshot = collect(stream=args.stream)
        save(snapshot)
    except (OSError, RuntimeError, KeyError, TypeError, ValueError) as error:
        sys.exit(f'Refresh failed; previous snapshot retained. {error}')
    if not args.stream:
        print(snapshot['updatedAt'], *(f'{len(snapshot[k])} {k}' for k in ('repos', 'pulls', 'issues')))


if __name__ == '__main__':
    main()
