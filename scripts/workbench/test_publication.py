import json
import time
import unittest
from unittest.mock import patch

import publication


def row(name='mysql', tag='v1.6.1', failed=True):
    return dict(name=name, release=dict(tag=tag), health=dict(releaseFailure=failed))


def package(*versions):
    return {'name': '@lando/mysql', 'dist-tags': {'latest': versions[0]},
            'versions': {v: dict(name='@lando/mysql', version=v) for v in versions}}


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.repo = dict(visibility='PUBLIC', isArchived=False, latestRelease=dict(
            tagName='v1.6.1', tagCommit=dict(oid='a' * 40), publishedAt='2026-12-12',
            isDraft=False, isPrerelease=False))
        self.manifest = dict(name='@lando/mysql', version='1.6.1')
        self.inventory = self.start('_inventory', {'mysql': self.repo})
        self.api = self.start('_api', self.manifest)
        self.registry = self.start('_registry', package('1.6.0', '1.6.1'))

    def start(self, name, value):
        mock = patch.object(publication, name, return_value=value)
        self.addCleanup(mock.stop)
        return mock.start()

    def result(self):
        item = row()
        publication.enrich([item])
        return item['publication']

    def test_only_failed_stable_public_releases_checked(self):
        skipped = [row(failed=False), row(failed=None), {}, dict(health=dict(repeatFailure=True))]
        unknown = [row(tag='v1.6.1-beta.1'), row(tag=None), dict(row(), visibility='PRIVATE'),
                   dict(row(), release=None), row(name='../foo')]
        publication.enrich(skipped + unknown)
        self.assertTrue(all('publication' not in r for r in skipped))
        self.assertTrue(all(r['publication']['status'] == 'unknown' for r in unknown))
        self.inventory.assert_not_called()

    def test_publication_does_not_require_latest(self):
        self.assertEqual(self.result(), dict(name='@lando/mysql', version='1.6.1',
                                             status='published', latest='1.6.0'))
        self.assertEqual(self.api.call_args.args[1], 'repos/lando/mysql/contents/package.json?ref=' + 'a' * 40)
        self.assertEqual(self.registry.call_args.args[0], '@lando/mysql')

    def test_missing_requires_valid_public_index(self):
        self.registry.return_value = package('1.6.0')
        self.assertEqual(self.result()['status'], 'missing')
        for data in (None, {}, {'versions': {}}, dict(package('1.6.0'), name='@lando/other'),
                     dict(package('1.6.0'), **{'dist-tags': {'latest': '1.6.1'}}),
                     dict(package('1.6.0'), **{'dist-tags': {'latest': '1.6.0', 'edge': '1.6.1'}}),
                     dict(package('1.6.0'), versions={'1.6.0': {}, '1.6.1': None})):
            self.registry.return_value = data
            self.assertEqual(self.result()['status'], 'unknown')
        self.registry.side_effect = TimeoutError()
        self.assertEqual(self.result()['status'], 'unknown')

    def test_no_registry_request_for_unverified_manifest(self):
        for bad in ({'private': True}, {'name': '@other/mysql'}, {'name': '@lando/a?b'},
                    {'version': '1.6.0'}, {'publishConfig': {'access': 'restricted'}},
                    {'publishConfig': {'registry': 'https://other.invalid/'}}):
            self.api.return_value = dict(self.manifest, **bad)
            self.assertEqual(self.result()['status'], 'unknown')
        self.api.return_value = None
        self.assertEqual(self.result()['status'], 'unknown')
        self.registry.assert_not_called()

    def test_changed_release_or_visibility(self):
        self.repo['latestRelease']['isPrerelease'] = True
        self.assertEqual(self.result()['status'], 'unknown')
        self.repo['latestRelease'].update(isPrerelease=False, tagName='v1.7.0')
        self.assertEqual(self.result()['status'], 'unknown')
        self.repo['latestRelease']['tagName'] = 'v1.6.1'
        self.repo['visibility'] = 'PRIVATE'
        self.assertEqual(self.result()['status'], 'unknown')
        self.api.assert_not_called()


class AnonymousRegistryTests(unittest.TestCase):
    @patch('publication.HTTPSConnection')
    def test_fixed_origin_no_redirect_or_auth(self, connect):
        conn = connect.return_value
        response = conn.getresponse.return_value
        response.status = 200
        response.length = 0
        response.read.return_value = json.dumps(package('1.6.1')).encode()
        deadline = time.monotonic() + 10
        self.assertEqual(publication._registry('@lando/mysql', deadline), package('1.6.1'))
        connect.assert_called_once_with('registry.npmjs.org', timeout=4)
        conn.request.assert_called_once_with('GET', '/@lando%2fmysql',
                                             headers={'Accept': 'application/vnd.npm.install-v1+json'})
        for status in (301, 403, 404, 429, 503):
            response.status = status
            self.assertIsNone(publication._registry('@lando/mysql', deadline))
        response.read.assert_called_once()


if __name__ == '__main__':
    unittest.main()
