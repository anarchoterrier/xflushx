import base64
import hashlib
import io
import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
from update_control import UpdateControl, PUBLIC_FILES, MANIFEST, VERSION
from worker_control import WorkerError


def archive(files=None, extra=None):
    root = Path(__file__).resolve().parent.parent
    contents = files or {name: (root / name).read_bytes() for name in PUBLIC_FILES}
    manifest = dict(schema=1, kind='xflushx-companion-update', version=VERSION,
                    files={name: hashlib.sha256(body).hexdigest() for name, body in contents.items()})
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED) as zipped:
        for name, body in contents.items(): zipped.writestr(name, body)
        zipped.writestr(MANIFEST, json.dumps(manifest))
        for name, body in (extra or {}).items(): zipped.writestr(name, body)
    return base64.b64encode(output.getvalue()).decode()


class TestCompanionUpdates(unittest.TestCase):
    def test_application_update_preserves_all_user_files_and_preflights(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            saved = {'companion/data.sqlite': b'saved database', 'private/credentials.json': b'local session',
                     'worker/batch-1/journal.jsonl': b'saved results', 'worker/batch-1/batch.json': b'saved queue'}
            for name, body in saved.items():
                target = root / name; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(body)
            updater = UpdateControl(root, os.environ.get('XFLUSHX_TEST_NODE'))
            result = updater.install({'archive': archive()})
            self.assertTrue(result['installed']); self.assertTrue(updater.pending_restart)
            for name, body in saved.items(): self.assertEqual((root / name).read_bytes(), body)
            self.assertTrue((root / MANIFEST).is_file())
            with self.assertRaises(WorkerError): updater.install({'archive': archive()})

    def test_rejects_non_application_paths_and_corruption(self):
        with tempfile.TemporaryDirectory() as temporary:
            updater = UpdateControl(temporary)
            for path in ('../outside.py', '/etc/test', 'companion/credentials.json', 'extension/shared-baseline.json'):
                with self.assertRaises(WorkerError): updater.unpack(archive(extra={path: b'not allowed'}))
            with self.assertRaises(WorkerError): updater.unpack('not a zip')
            self.assertEqual(list(Path(temporary).iterdir()), [])

    def test_rolls_back_partial_installation(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name in PUBLIC_FILES:
                target = root / name; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(b'old app')
            updater = UpdateControl(root)
            write = updater.write
            def failing_write(target, body):
                if target == root / PUBLIC_FILES[2] and body != b'old app': raise OSError('synthetic write failure')
                write(target, body)
            with patch.object(updater, 'preflight'), patch.object(updater, 'write', side_effect=failing_write):
                with self.assertRaises(WorkerError): updater.install({'archive': archive()})
            for name in PUBLIC_FILES: self.assertEqual((root / name).read_bytes(), b'old app')
            self.assertFalse(updater.pending_restart)
            self.assertTrue(list((root / '.companion-updates').glob('*/backup.json')))

    def test_rejects_symlink_destination(self):
        if os.name == 'nt': self.skipTest('Windows symlink creation may require privileges')
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary); (root / 'companion').symlink_to('/tmp', target_is_directory=True)
            with self.assertRaises(WorkerError): UpdateControl(root).target('companion/server.py')


if __name__ == '__main__': unittest.main()
