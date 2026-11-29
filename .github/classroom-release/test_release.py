import io
import unittest
from unittest.mock import patch

import release


def script(source):
    return [dict(type='SERVER_JS', name='Example', source=source)]


class Classroom:
    def __init__(self):
        self.live = 11
        self.editor = script('before')
        self.versions = {11: self.editor}
        self.main = 'reviewed'
        self.fail = None
        self.writes = []

    def version(self):
        return self.live

    def contents(self, version=None):
        return self.editor if version is None else self.versions[version]

    def head(self):
        return self.main

    def gas_health(self):
        pass

    def pages(self, paths, tree, build=False):
        if build and tree is AFTER and self.fail == 'pages':
            raise RuntimeError('site unavailable')

    def gas(self, route, method, body):
        self.writes.append((route, method))
        if route == '/content':
            self.editor = body['files']
            return {}
        assert route == '/versions'
        self.versions[12] = self.editor
        return {'versionNumber': 12}

    def candidate_commit(self, *args):
        return 'candidate-commit', 'original-tree'

    def set_version(self, version, description):
        self.writes.append(('deploy', version))
        self.live = version

    def set_ref(self, commit):
        self.writes.append(('publish', commit))
        self.main = commit
        if commit == 'candidate-commit' and self.fail == 'uncertain':
            raise RuntimeError('connection closed after update')
        if commit == 'candidate-commit' and self.fail == 'concurrent':
            self.main = 'external'
            raise RuntimeError('changed externally')

    def tree_commit(self, parent, tree, message):
        assert parent == self.main and tree == 'original-tree'
        return 'undo'


BEFORE = {'index.html': 'oldweb', 'Example.gs': 'before'}
AFTER = {'index.html': 'newweb', 'Example.gs': 'after'}


class PublishTests(unittest.TestCase):
    def setUp(self):
        self.t = Classroom()
        p = patch.object(release, 'plan', return_value=(
            {'gasVersion': 11}, BEFORE, AFTER, ['index.html'], ['Example.gs']))
        p.start()
        self.addCleanup(p.stop)
        g = patch.object(release, 'gas_files', side_effect=lambda tree: script(tree['Example.gs']))
        g.start()
        self.addCleanup(g.stop)

    def run_mode(self, mode):
        release.execute(self.t, 'reviewed', 'candidate', mode)

    def test_rehearsal_is_read_only(self):
        self.run_mode('rehearse')
        self.assertEqual(self.t.writes, [])

    def test_combined_release(self):
        self.run_mode('release')
        self.assertEqual((self.t.main, self.t.live, self.t.editor), ('candidate-commit', 12, script('after')))

    def test_stale_approval(self):
        self.t.main = 'other'
        with self.assertRaises(RuntimeError):
            self.run_mode('release')
        self.assertEqual(self.t.writes, [])

    def test_unpublished_gas_editor_changes(self):
        self.t.editor = script('external')
        with self.assertRaises(RuntimeError):
            self.run_mode('release')
        self.assertEqual(self.t.writes, [])

    def test_failed_publish_recovers_prior_contents(self):
        for failure in ('pages', 'uncertain'):
            with self.subTest(failure=failure):
                self.t = Classroom()
                self.t.fail = failure
                with self.assertRaises(RuntimeError):
                    self.run_mode('release')
                self.assertEqual((self.t.main, self.t.live, self.t.editor), ('undo', 11, script('before')))

    def test_never_rewinds_external_main(self):
        self.t.fail = 'concurrent'
        with self.assertRaisesRegex(RuntimeError, '其他提交'):
            self.run_mode('release')
        self.assertEqual(self.t.main, 'external')

    def test_public_tree_excludes_private_script_and_config(self):
        for name in ('Code.gs', 'appsscript.json', '.github/workflows/test.yml', '.env', 'tests/file.js'):
            self.assertFalse(release.WEB.fullmatch(name))


class GoogleDenialTests(unittest.TestCase):
    def test_scoped_diagnostics_never_print_raw_responses(self):
        client = object.__new__(release.Targets)
        client.google = 'test'
        for marker, expected in (
            ('ACCESS_TOKEN_SCOPE_INSUFFICIENT', '必要範圍'),
            ('SERVICE_DISABLED', '未啟用'),
            ('unknown private response', '未提供'),
        ):
            with self.subTest(marker=marker):
                response = io.BytesIO((marker + ' private-id').encode())
                failure = release.error.HTTPError('https://example.invalid', 403, 'Forbidden', {}, response)
                with patch.object(release, 'api', side_effect=failure), self.assertRaises(RuntimeError) as caught:
                    client.gas('/content', 'PUT', {'files': []})
                self.assertIn(expected, str(caught.exception))
                self.assertNotIn('private-id', str(caught.exception))
