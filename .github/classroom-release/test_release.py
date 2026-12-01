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

    def partial_release(self):
        self.t.live = 12
        self.t.versions[12] = script('after')
        self.t.release_version_matches = lambda version, label: version == 12 and label == '教室發布 candidate'

    def test_finish_same_verified_partial_release(self):
        for draft in ('before', 'after'):
            with self.subTest(draft=draft):
                self.t = Classroom()
                self.partial_release()
                self.t.editor = script(draft)
                self.run_mode('release')
                self.assertEqual((self.t.main, self.t.live, self.t.editor), ('candidate-commit', 12, script('after')))
                self.assertNotIn(('/versions', 'POST'), self.t.writes)
                self.assertFalse(any(kind == 'deploy' for kind, _ in self.t.writes))

    def test_unknown_partial_release_is_never_written(self):
        for variant in ('foreign label', 'foreign live content', 'foreign editor', 'foreign baseline', 'older version', 'rehearse'):
            with self.subTest(variant=variant):
                self.t = Classroom()
                self.partial_release()
                if variant == 'foreign label':
                    self.t.release_version_matches = lambda *args: False
                if variant == 'foreign live content':
                    self.t.versions[12] = script('foreign')
                if variant == 'foreign editor':
                    self.t.editor = script('foreign')
                if variant == 'foreign baseline':
                    self.t.versions[11] = script('foreign')
                if variant == 'older version':
                    self.t.live = 10
                with self.assertRaises(RuntimeError):
                    self.run_mode('rehearse' if variant == 'rehearse' else 'release')
                self.assertEqual(self.t.writes, [])

    def test_failed_resume_preserves_deployment_and_prior_draft(self):
        self.partial_release()
        self.t.fail = 'pages'
        with self.assertRaisesRegex(RuntimeError, 'site unavailable'):
            self.run_mode('release')
        self.assertEqual((self.t.main, self.t.live, self.t.editor), ('undo', 12, script('before')))
        self.assertFalse(any(kind == 'deploy' for kind, _ in self.t.writes))

    @patch('release.time.sleep')
    def test_delayed_deployment_read_does_not_undo_release(self, sleep):
        remaining = [11, 11]
        read_version = self.t.version
        self.t.version = lambda: remaining.pop() if self.t.live == 12 and remaining else read_version()
        self.run_mode('release')
        self.assertTrue(sleep.called)
        self.assertEqual((self.t.main, self.t.live, self.t.editor), ('candidate-commit', 12, script('after')))

    def simulate_final_version_reads(self, versions):
        reads = iter(versions)
        def read_version():
            if self.t.main == 'candidate-commit':
                return next(reads, self.t.live)
            return self.t.live
        self.t.version = read_version

    @patch('release.time.sleep')
    def test_final_read_can_return_previous_version_after_new_version_was_verified(self, sleep):
        self.simulate_final_version_reads([11, 12])
        self.run_mode('release')
        sleep.assert_called_once_with(3)
        self.assertEqual((self.t.main, self.t.live), ('candidate-commit', 12))
        self.assertNotIn(('deploy', 11), self.t.writes)

    @patch('release.time.sleep')
    def test_persistent_previous_version_at_final_read_rolls_back(self, sleep):
        self.simulate_final_version_reads([11] * 12)
        with self.assertRaisesRegex(RuntimeError, '預期 12，第 12 次讀到 11'):
            self.run_mode('release')
        self.assertEqual(sleep.call_count, 11)
        self.assertEqual((self.t.main, self.t.live, self.t.editor), ('undo', 11, script('before')))

    @patch('release.time.sleep')
    def test_foreign_version_at_final_read_stops_without_rollback(self, sleep):
        def deploy_elsewhere(paths, tree, build=False):
            if self.t.main == 'candidate-commit':
                self.t.live = 99
        self.t.pages = deploy_elsewhere
        self.simulate_final_version_reads([99, 12])
        with self.assertRaisesRegex(RuntimeError, '其他部署'):
            self.run_mode('release')
        sleep.assert_not_called()
        self.assertEqual(self.t.live, 99)
        self.assertNotIn(('deploy', 11), self.t.writes)

    @patch('release.time.sleep')
    def test_foreign_deployment_is_not_restored_or_published(self, sleep):
        self.t.set_version = lambda *args: setattr(self.t, 'live', 99)
        with self.assertRaisesRegex(RuntimeError, '其他部署'):
            self.run_mode('release')
        sleep.assert_not_called()
        self.assertEqual((self.t.main, self.t.live), ('reviewed', 99))

    @patch('release.time.sleep')
    def test_ambiguous_deployment_write_is_explicitly_restored(self, sleep):
        set_version = self.t.set_version
        def update(version, label):
            set_version(version, label)
            if version == 12:
                self.t.version = lambda: 11
                raise OSError('response lost after update')
        self.t.set_version = update
        with self.assertRaisesRegex(OSError, 'response lost'):
            self.run_mode('release')
        self.assertEqual((self.t.main, self.t.live, self.t.editor), ('reviewed', 11, script('before')))
        self.assertIn(('deploy', 11), self.t.writes)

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
    def test_resuming_requires_both_immutable_version_and_deployment_labels(self):
        client = object.__new__(release.Targets)
        label = '教室發布 tested'
        for current, snapshot, expected in (
            (label, label, True), ('another', label, False), (label, 'another', False),
        ):
            responses = [
                {'deploymentConfig': {'versionNumber': 12, 'description': current}},
                {'versionNumber': 12, 'description': snapshot},
            ]
            with self.subTest(current=current, snapshot=snapshot), patch.object(client, 'gas', side_effect=responses):
                self.assertEqual(client.release_version_matches(12, label), expected)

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
