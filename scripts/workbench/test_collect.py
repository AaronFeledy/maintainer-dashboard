import io
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import collect

from collect import activity


def at(day):
    return f'2026-12-{day:02d}T00:00:00Z'


def event(day, login, role='NONE', *, bot=False, review=False):
    return {
        'author': {'login': login, '__typename': 'Bot' if bot else 'User'} if login else None,
        'authorAssociation': role,
        ('submittedAt' if review else 'createdAt'): at(day),
    }


def thread(*comments, reviews=(), role='NONE', bot=False):
    return dict(event(1, 'op', role, bot=bot),
                labels={'nodes': [{'name': 'needs review'}, {'name': 'bug'}]},
                comments={'totalCount': len(comments), 'nodes': comments},
                reviews={'totalCount': len(reviews), 'nodes': reviews})


class TestActivity(unittest.TestCase):
    def test_own_follow_up_and_bots_are_not_replies(self):
        raw = thread(event(2, 'OP', 'OWNER'), event(3, 'bot', 'MEMBER', bot=True),
                     event(4, 'ci[bot]', 'COLLABORATOR'), role='OWNER')
        self.assertEqual(activity(raw, False), dict(
            labels=['needs review', 'bug'], bot=False, authorMaintainer=True,
            lastHuman=None, lastMaintainer=None, lastContributor=at(2), maintainer=False))

    def test_review_without_comments(self):
        raw = thread(reviews=[event(2, 'reviewer', 'COLLABORATOR', review=True)], bot=True)
        result = activity(raw, True)
        self.assertTrue(result['bot'])
        self.assertIs(result['maintainer'], True)
        self.assertEqual(result['lastMaintainer'], at(2))
        self.assertEqual(result['lastHuman'], at(2))
        self.assertIsNone(result['lastContributor'])

    def test_distinct_sources(self):
        raw = thread(event(2, 'first', 'OWNER'), event(4, 'visitor'), event(5, 'op'),
                     reviews=[event(3, 'second', 'MEMBER', review=True)])
        result = activity(raw, True)
        self.assertEqual(result['lastMaintainer'], at(3))
        self.assertEqual(result['lastHuman'], at(4))
        self.assertEqual(result['lastContributor'], at(5))

    def test_truncation_does_not_imply_no_reply(self):
        raw = thread(event(3, 'visitor'))
        raw['comments']['totalCount'] += 1
        result = activity(raw, False)
        self.assertIsNone(result['maintainer'])
        self.assertEqual(result['lastContributor'], at(3))
        raw['comments']['nodes'] = [event(4, 'owner', 'OWNER')]
        result = activity(raw, False)
        self.assertIs(result['maintainer'], True)
        self.assertEqual(result['lastMaintainer'], at(4))
        self.assertIsNone(result['lastContributor'])  # Creation may be stale.

    def test_partial_cross_stream(self):
        raw = thread(event(2, 'owner', 'OWNER'), reviews=[event(4, 'user', review=True)])
        raw['reviews']['totalCount'] += 1
        result = activity(raw, True)
        self.assertIs(result['maintainer'], True)
        self.assertIsNone(result['lastMaintainer'])  # Missing review may be newer.
        self.assertEqual(result['lastHuman'], at(4))
        self.assertEqual(result['lastContributor'], at(1))

    def test_incomplete_metadata(self):
        raw = thread(event(2, None, 'NONE'))
        self.assertIs(activity(raw, False)['maintainer'], False)
        self.assertIsNone(activity(raw, False)['lastHuman'])
        raw['comments']['nodes'] = [None]
        self.assertIsNone(activity(raw, False)['maintainer'])
        raw = thread()
        raw['reviews'] = None
        self.assertIsNone(activity(raw, True)['maintainer'])
        self.assertIs(activity(raw, False)['maintainer'], False)


def page(nodes, count, cursor=None):
    return dict(nodes=nodes, totalCount=count,
                pageInfo=dict(hasNextPage=bool(cursor), endCursor=cursor))


def post(number, updated):
    return dict(thread(), number=number, title='line one\nline two', url='url',
                createdAt=at(number), updatedAt=at(updated), isDraft=False,
                commits={'nodes': []}, reviewDecision=None)


def repo(name, issues, pulls):
    return dict(name=name, visibility='PUBLIC', isArchived=False, stargazerCount=1,
                pushedAt=at(2), latestRelease=None, defaultBranchRef=None,
                description=None, primaryLanguage=None, releases=page([], 0),
                issues=issues, pullRequests=pulls)


class TestSave(unittest.TestCase):
    def test_custom_destination_and_failed_replacement(self):
        self.assertEqual(collect.DEFAULT_OUTPUT, Path(__file__).resolve().with_name('data.json'))
        with tempfile.TemporaryDirectory() as directory:
            dest = Path(directory) / 'nested' / 'snapshot.json'
            with patch.dict(os.environ, WORKBENCH_FILE=str(dest)):
                collect.save({'version': 1})
                with patch('os.replace', side_effect=OSError('not writable')):
                    with self.assertRaises(OSError):
                        collect.save({'version': 2})
                self.assertEqual(json.loads(dest.read_text()), {'version': 1})
                self.assertEqual(list(dest.parent.iterdir()), [dest])


class TestDetails(unittest.TestCase):
    def test_published_releases_backfill_across_drafts(self):
        row = repo('cli', page([], 0), page([], 0))
        releases = [dict(tagName=f'v{i}', publishedAt=at(i), url=f'url{i}', isDraft=i == 6)
                    for i in range(7, 0, -1)]
        row.update(description='CLI', primaryLanguage={'name': 'JavaScript'},
                   latestRelease=releases[2], releases=page(releases[:5], 7, 'next'))
        tail = dict(row, releases=page(releases[5:], 7))
        with patch.object(collect, 'graphql', return_value={'repository': tail}) as request:
            result = collect.summary(row)
        request.assert_called_once()
        self.assertEqual(request.call_args.kwargs, {'name': 'cli', 'after': 'next'})
        self.assertEqual(result['name'], 'cli')
        self.assertEqual(result['description'], 'CLI')
        self.assertEqual(result['language'], 'JavaScript')
        self.assertEqual(result['release'], {'tag': 'v5', 'date': at(5), 'url': 'url5'})
        self.assertEqual(result['releases'], [
            dict(tagName=f'v{i}', publishedAt=at(i), url=f'url{i}') for i in (7, 5, 4, 3, 2)])

    def test_recheck_public_repo_on_release_pagination(self):
        row = repo('cli', page([], 0), page([], 0))
        row['releases'] = page([], 1, 'next')
        for change in (dict(visibility='PRIVATE'), dict(isArchived=True), dict(name='other')):
            with self.subTest(change=change), patch.object(
                    collect, 'graphql', return_value={'repository': dict(row, **change)}):
                with self.assertRaises(RuntimeError):
                    collect.summary(row)

    def test_pr_counts_include_events_outside_activity_window(self):
        raw = post(1, 2)
        raw['comments']['totalCount'] = 24
        raw['reviews']['totalCount'] = 29
        pull, = collect.item_rows('cli', 'pullRequests', page([raw], 1))
        self.assertEqual((pull['repo'], pull['comments'], pull['reviewCount']), ('cli', 24, 29))


class TestCollection(unittest.TestCase):
    def setUp(self):
        self.first = repo('v4-preview', page([post(5, 5)], 2, 'older'), page([post(4, 4)], 1))
        self.second = repo('cli', page([post(3, 6)], 1), page([], 0))
        self.tail = repo('v4-preview', page([post(1, 9)], 2), page([], 0))
        self.started = threading.Event()
        self.resume = threading.Event()
        self.resume.set()
        self.events = []
        self.output = io.StringIO()
        for name, func in [('graphql', self.graphql), ('enrich', self.enrich),
                           ('verify_publications', self.verify), ('save', None)]:
            mock = patch.object(collect, name, side_effect=func)
            self.addCleanup(mock.stop)
            setattr(self, name + '_mock', mock.start())
        stdout = patch('sys.stdout', self.output)
        self.addCleanup(stdout.stop)
        stdout.start()

    def graphql(self, query, after=None, name=None):
        order = 'field:CREATED_AT,direction:DESC'
        if name is None:
            self.assertEqual(query.count(order), 3)
            self.assertIn('primaryLanguage { name }', query)
            self.assertIn('releases(first:5', query)
            if after is None:
                return {'repositories': page([self.first], 2, 'more')}
            self.assertEqual(after, 'more')
            self.assertTrue(self.started.wait(2))
            return {'repositories': page([self.second], 2)}
        self.started.set()
        if after is None:
            self.assertIn('query($name:String!)', query)
            raise collect.ListChanged('Unstable after retry')
        self.assertEqual((name, after), ('v4-preview', 'older'))
        self.assertIn(order, query)
        self.assertTrue(self.resume.wait(3), 'backlog blocked organization pagination')
        return {'repository': self.tail}

    def flush(self):
        self.assertIs(threading.current_thread(), threading.main_thread())
        lines = self.output.getvalue().splitlines()
        self.assertEqual(len(lines), len(self.events) + 1)
        event = json.loads(lines[-1])
        self.assertEqual(lines[-1], json.dumps(event, separators=(',', ':')))
        self.assertEqual(set(event), {'stage', 'total', 'repos', 'pulls', 'issues'})
        self.assertEqual(event['total'], 2)
        self.events.append(event)
        if event['stage'] == 'backlog':
            self.resume.set()

    def enrich(self, repos):
        if self.events:
            self.assertEqual(self.events[-1]['stage'], 'releases')
        for row in repos:
            row['debt'] = {'status': 'ok'}

    def verify(self, repos):
        if self.events:
            self.assertEqual(self.events[-1]['stage'], 'publication')
        for row in repos:
            row['published'] = True

    def test_stream_overlaps_backlog_and_only_saves_complete_snapshot(self):
        self.resume.clear()
        self.output.flush = self.flush
        collect.main(['--stream'])
        self.assertEqual(len(self.output.getvalue().splitlines()), 5)
        self.assertEqual([e['stage'] for e in self.events],
                         ['activity', 'activity', 'backlog', 'releases', 'publication'])
        self.assertEqual([len(e['repos']) for e in self.events], [1, 2, 2, 2, 2])
        self.assertEqual([len(e['pulls']) for e in self.events], [1] * 5)
        self.assertEqual([[r['number'] for r in e['issues']] for e in self.events],
                         [[5], [5, 3], [5, 3], [1, 3, 5], [1, 3, 5]])
        first = self.events[0]
        self.assertIsNone(first['repos'][0]['description'])
        self.assertIsNone(first['repos'][0]['language'])
        self.assertEqual(first['repos'][0]['releases'], [])
        self.assertEqual(first['pulls'][0]['comments'], 0)
        self.assertEqual(first['pulls'][0]['reviewCount'], 0)
        self.assertNotIn('debt', self.events[-2]['repos'][0])
        self.assertIn('debt', self.events[-1]['repos'][0])
        self.assertNotIn('published', self.events[-1]['repos'][0])
        self.save_mock.assert_called_once()
        data = self.save_mock.call_args.args[0]
        self.assertEqual([r['name'] for r in data['repos']], ['cli', 'v4-preview'])
        self.assertTrue(all(r['published'] for r in data['repos']))
        self.assertEqual(data['issues'], self.events[-1]['issues'])
        self.assertEqual(data['pulls'], self.events[-1]['pulls'])
        self.assertNotIn('stage', data)

    def test_plain_output(self):
        collect.main([])
        self.assertRegex(self.output.getvalue(), r'^\S+ 2 repos 1 pulls 3 issues\n$')
        self.save_mock.assert_called_once()

    def test_invalid_tail_never_saved(self):
        for change in (dict(name='other'), dict(visibility='PRIVATE'),
                       dict(issues=page([], 2)), dict(issues=page([post(5, 9)], 2)),
                       dict(issues=page([post(1, 9)], 3))):
            with self.subTest(change=change), patch.dict(self.tail, change):
                with self.assertRaises(SystemExit):
                    collect.main(['--stream'])
                self.enrich_mock.assert_not_called()
                self.save_mock.assert_not_called()

    def test_changed_list_replaces_head_only_for_affected_repo(self):
        def churn(query, after=None, name=None):
            if name is not None and after is None:
                return {'repository':repo(name, page([post(7, 7)], 1), page([], 0))}
            return self.graphql(query, after, name)
        self.graphql_mock.side_effect = churn
        self.tail['issues']['totalCount'] = 1
        result = collect.collect()
        self.assertEqual([(x['repo'],x['number']) for x in result['issues']], [('v4-preview',7),('cli',3)])
        self.assertEqual(result['repos'][1]['issues'],1)
        self.assertEqual(len(result['pulls']),1)
        self.assertEqual(self.graphql_mock.call_count,4)

    def test_failed_publication_never_saved(self):
        self.verify_publications_mock.side_effect = RuntimeError('npm failure')
        with self.assertRaises(SystemExit):
            collect.main(['--stream'])
        self.save_mock.assert_not_called()


if __name__ == '__main__':
    unittest.main()
